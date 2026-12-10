package proxy

import (
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
)

// New forwards everything Go does not serve yet to the Node server, WebSocket upgrades included.
func New(upstream *url.URL) *httputil.ReverseProxy {
	return &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(upstream)
			// Node checks the Host header (trusted origins, SSR base URL), so it must see the browser's.
			r.Out.Host = r.In.Host

			// Rewrite strips inbound X-Forwarded-* from Out; restore them so Node reads the same
			// client IP and protocol it reads today when Traefik or Cloudflare sit in front.
			// X-Forwarded-Host stays stripped: Node trusts it from loopback (for SSR), and every
			// request now reaches Node from loopback, so a client could spoof the host through Go.
			for _, h := range []string{"X-Forwarded-For", "X-Forwarded-Proto"} {
				if v, ok := r.In.Header[h]; ok {
					r.Out.Header[h] = v
				}
			}
			// Without a header Node used to fall back to the socket address, which is now 127.0.0.1.
			if r.Out.Header.Get("X-Forwarded-For") == "" {
				if ip, _, err := net.SplitHostPort(r.In.RemoteAddr); err == nil {
					r.Out.Header.Set("X-Forwarded-For", ip)
				}
			}
		},
		// Logs and deploy output stream over plain HTTP too; flush immediately.
		FlushInterval: -1,
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			slog.Error("node upstream unavailable", "path", r.URL.Path, "err", err)
			w.WriteHeader(http.StatusBadGateway)
		},
	}
}
