// Package auth resolves the caller's session by asking the Node server, which still owns better-auth.
// Node answers with the same validateRequest result its tRPC context uses, so cookies, API keys,
// sign-in blocks and rate limits behave exactly as they do for tRPC procedures.
package auth

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"time"
)

const SessionPath = "/api/internal/session"

// Hop-by-hop and body headers make no sense on the GET we send to Node.
var skippedHeaders = map[string]bool{
	"Connection": true, "Keep-Alive": true, "Proxy-Connection": true, "Te": true, "Trailer": true,
	"Transfer-Encoding": true, "Upgrade": true, "Content-Length": true, "Content-Type": true,
	"Content-Encoding": true, "Accept-Encoding": true, "X-Forwarded-Host": true,
}

type Session struct {
	ID                   string  `json:"id"`
	UserID               string  `json:"userId"`
	ActiveOrganizationID string  `json:"activeOrganizationId"`
	APIKeyID             string  `json:"apiKeyId,omitempty"`
	ImpersonatedBy       string  `json:"impersonatedBy,omitempty"`
	SignInBlock          *string `json:"signInBlock"`
}

type User struct {
	ID    string `json:"id"`
	Email string `json:"email"`
	Role  string `json:"role"`
}

type RateLimit struct {
	RetryAfterSeconds *int `json:"retryAfterSeconds"`
}

type Result struct {
	Session     *Session   `json:"session"`
	User        *User      `json:"user"`
	RateLimited *RateLimit `json:"rateLimited,omitempty"`
}

func (r Result) Authenticated() bool { return r.Session != nil && r.User != nil }

type Client struct {
	endpoint string
	http     *http.Client
}

func NewClient(upstream *url.URL) *Client {
	return &Client{
		endpoint: upstream.JoinPath(SessionPath).String(),
		http:     &http.Client{Timeout: 15 * time.Second},
	}
}

func (c *Client) Resolve(ctx context.Context, in *http.Request) (Result, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.endpoint, nil)
	if err != nil {
		return Result{}, err
	}
	for name, values := range in.Header {
		if !skippedHeaders[http.CanonicalHeaderKey(name)] {
			req.Header[name] = values
		}
	}
	req.Host = in.Host
	// Same fallback as the proxy: Node can no longer read the client's socket address.
	if req.Header.Get("X-Forwarded-For") == "" {
		if ip, _, err := net.SplitHostPort(in.RemoteAddr); err == nil {
			req.Header.Set("X-Forwarded-For", ip)
		}
	}

	resp, err := c.http.Do(req)
	if err != nil {
		return Result{}, fmt.Errorf("resolve session: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return Result{}, fmt.Errorf("resolve session: node answered %d", resp.StatusCode)
	}
	var out Result
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return Result{}, fmt.Errorf("resolve session: %w", err)
	}
	return out, nil
}

type ctxKey struct{}

func WithResult(ctx context.Context, r Result) context.Context {
	return context.WithValue(ctx, ctxKey{}, r)
}

func FromContext(ctx context.Context) (Result, bool) {
	r, ok := ctx.Value(ctxKey{}).(Result)
	return r, ok
}
