// Package auth asks the Node server who the caller is. Node still owns better-auth and answers with
// the same validateRequest result its tRPC context uses.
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

type Session struct {
	ID                   string  `json:"id"`
	UserID               string  `json:"userId"`
	ActiveOrganizationID string  `json:"activeOrganizationId"`
	SignInBlock          *string `json:"signInBlock"`
}

type User struct {
	ID string `json:"id"`
}

type Result struct {
	Session     *Session `json:"session"`
	User        *User    `json:"user"`
	RateLimited *struct {
		RetryAfterSeconds *int `json:"retryAfterSeconds"`
	} `json:"rateLimited"`

	// Only filled when Resolve is asked for access: resolvePermissions and the Cloud plan check.
	Permissions map[string]map[string]bool `json:"permissions"`
	PlanAccess  *bool                      `json:"planAccess"`
	// Set when Resolve is given a check that withPermission would reject: the rejection message.
	Denied *string `json:"denied"`
}

type Client struct {
	url  string
	http *http.Client
}

func NewClient(node *url.URL) *Client {
	return &Client{
		url:  node.JoinPath("/api/internal/session").String(),
		http: &http.Client{Timeout: 15 * time.Second},
	}
}

// Resolve asks Node for the caller's session. With withAccess it also gets permissions and the plan
// check; check ("resource:action") additionally runs Node's checkPermission.
func (c *Client) Resolve(ctx context.Context, in *http.Request, withAccess bool, check string) (Result, error) {
	u := c.url
	if withAccess {
		u += "?access=1&check=" + url.QueryEscape(check)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return Result{}, err
	}
	// Forward the caller's headers (cookie, x-api-key, client IP) so Node sees the original request.
	req.Header = in.Header.Clone()
	req.Header.Del("Content-Length")
	req.Header.Del("Accept-Encoding")
	req.Host = in.Host
	if req.Header.Get("X-Forwarded-For") == "" {
		if ip, _, err := net.SplitHostPort(in.RemoteAddr); err == nil {
			req.Header.Set("X-Forwarded-For", ip)
		}
	}

	resp, err := c.http.Do(req)
	if err != nil {
		return Result{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return Result{}, fmt.Errorf("node answered %d", resp.StatusCode)
	}
	var out Result
	err = json.NewDecoder(resp.Body).Decode(&out)
	return out, err
}

type ctxKey struct{}

func WithResult(ctx context.Context, r Result) context.Context {
	return context.WithValue(ctx, ctxKey{}, r)
}

func FromContext(ctx context.Context) Result {
	r, _ := ctx.Value(ctxKey{}).(Result)
	return r
}
