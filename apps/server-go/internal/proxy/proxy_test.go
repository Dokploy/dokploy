package proxy_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/dokploy/dokploy/apps/server-go/internal/proxy"
)

type seen struct {
	Path, Query, Host, XFF, XFH, XFP, CF string
}

func echoUpstream(t *testing.T) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(seen{
			Path: r.URL.Path, Query: r.URL.RawQuery, Host: r.Host,
			XFF: r.Header.Get("X-Forwarded-For"), XFH: r.Header.Get("X-Forwarded-Host"),
			XFP: r.Header.Get("X-Forwarded-Proto"), CF: r.Header.Get("Cf-Connecting-Ip"),
		})
	}))
}

func do(t *testing.T, h http.Handler, req *http.Request) seen {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d", rec.Code)
	}
	var s seen
	if err := json.Unmarshal(rec.Body.Bytes(), &s); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestForwardsPathQueryAndHost(t *testing.T) {
	up := echoUpstream(t)
	defer up.Close()
	u, _ := url.Parse(up.URL)
	h := proxy.New(u)

	req := httptest.NewRequest(http.MethodGet, "http://panel.example.com/api/trpc/project.all?batch=1", nil)
	req.RemoteAddr = "203.0.113.7:51000"
	s := do(t, h, req)

	if s.Path != "/api/trpc/project.all" || s.Query != "batch=1" {
		t.Errorf("path/query = %q %q", s.Path, s.Query)
	}
	if s.Host != "panel.example.com" {
		t.Errorf("host = %q, want the browser's host", s.Host)
	}
	if s.XFF != "203.0.113.7" {
		t.Errorf("X-Forwarded-For = %q, want the client IP when none was sent", s.XFF)
	}
}

func TestKeepsUpstreamForwardedHeadersButDropsForwardedHost(t *testing.T) {
	up := echoUpstream(t)
	defer up.Close()
	u, _ := url.Parse(up.URL)
	h := proxy.New(u)

	req := httptest.NewRequest(http.MethodGet, "http://panel.example.com/", nil)
	req.RemoteAddr = "10.0.0.2:4000"
	req.Header.Set("X-Forwarded-For", "198.51.100.1, 10.0.0.2")
	req.Header.Set("X-Forwarded-Proto", "https")
	req.Header.Set("X-Forwarded-Host", "evil.example.com")
	req.Header.Set("Cf-Connecting-Ip", "198.51.100.1")
	s := do(t, h, req)

	if s.XFF != "198.51.100.1, 10.0.0.2" {
		t.Errorf("X-Forwarded-For = %q, want it unchanged", s.XFF)
	}
	if s.XFP != "https" || s.CF != "198.51.100.1" {
		t.Errorf("proto=%q cf=%q", s.XFP, s.CF)
	}
	if s.XFH != "" {
		t.Errorf("X-Forwarded-Host = %q, want it dropped", s.XFH)
	}
}

func TestWebSocketPassthrough(t *testing.T) {
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer c.CloseNow()
		for {
			typ, msg, err := c.Read(r.Context())
			if err != nil {
				return
			}
			if err := c.Write(r.Context(), typ, append([]byte("echo:"), msg...)); err != nil {
				return
			}
		}
	}))
	defer up.Close()
	u, _ := url.Parse(up.URL)
	front := httptest.NewServer(proxy.New(u))
	defer front.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, strings.Replace(front.URL, "http", "ws", 1)+"/docker-container-logs?containerId=x", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.CloseNow()
	if err := c.Write(ctx, websocket.MessageText, []byte("hello")); err != nil {
		t.Fatal(err)
	}
	_, msg, err := c.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if string(msg) != "echo:hello" {
		t.Errorf("got %q", msg)
	}
}

func TestStreamsWithoutBuffering(t *testing.T) {
	release := make(chan struct{})
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("first\n"))
		w.(http.Flusher).Flush()
		<-release
		_, _ = w.Write([]byte("second\n"))
	}))
	defer up.Close()
	u, _ := url.Parse(up.URL)
	front := httptest.NewServer(proxy.New(u))
	defer front.Close()
	defer close(release)

	resp, err := http.Get(front.URL + "/stream")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	buf := make([]byte, 6)
	done := make(chan error, 1)
	go func() {
		_, err := resp.Body.Read(buf)
		done <- err
	}()
	select {
	case err := <-done:
		if err != nil || string(buf) != "first\n" {
			t.Fatalf("read %q, %v", buf, err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("first chunk was buffered by the proxy")
	}
}

func TestUpstreamDownIsBadGateway(t *testing.T) {
	u, _ := url.Parse("http://127.0.0.1:1")
	rec := httptest.NewRecorder()
	proxy.New(u).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusBadGateway {
		t.Errorf("status %d", rec.Code)
	}
}
