package server

import (
	"net/http"
	"net/url"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/dokploy/dokploy/apps/server-go/internal/api"
	"github.com/dokploy/dokploy/apps/server-go/internal/auth"
	"github.com/dokploy/dokploy/apps/server-go/internal/db"
	"github.com/dokploy/dokploy/apps/server-go/internal/proxy"
)

// Same headers apps/dokploy/server/server.ts sets; Node keeps setting them on what it serves.
var securityHeaders = map[string]string{
	"X-Frame-Options":                   "DENY",
	"Content-Security-Policy":           "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
	"Permissions-Policy":                "camera=(), microphone=(), geolocation=()",
	"X-Permitted-Cross-Domain-Policies": "none",
	"Cross-Origin-Opener-Policy":        "same-origin",
	"X-Content-Type-Options":            "nosniff",
	"Referrer-Policy":                   "strict-origin-when-cross-origin",
}

type Options struct {
	NodeUpstream *url.URL
	Queries      *db.Queries
	IsCloud      bool
}

func New(opts Options) http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.Recoverer)

	r.Route(api.Prefix, func(r chi.Router) {
		r.Use(withSecurityHeaders)
		api.Mount(r, opts.Queries, auth.NewClient(opts.NodeUpstream), opts.IsCloud)
	})
	// Node's session endpoint answers for whoever reaches it; only Go may call it.
	r.Handle("/api/internal/*", withSecurityHeaders(http.NotFoundHandler()))

	r.Handle("/*", proxy.New(opts.NodeUpstream))
	return r
}

func withSecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		for k, v := range securityHeaders {
			w.Header().Set(k, v)
		}
		next.ServeHTTP(w, r)
	})
}
