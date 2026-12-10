package api

import (
	"net/http"
	"strconv"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humachi"
	"github.com/go-chi/chi/v5"

	"github.com/dokploy/dokploy/apps/server-go/internal/auth"
	"github.com/dokploy/dokploy/apps/server-go/internal/db"
)

const Prefix = "/api/v2"

type API struct {
	huma    huma.API
	queries *db.Queries
	auth    *auth.Client
	isCloud bool
}

// New registers every Go endpoint on r, which must be mounted at Prefix.
func New(r chi.Router, queries *db.Queries, authClient *auth.Client, isCloud bool) huma.API {
	// Handlers return [] for empty lists, so the generated TypeScript types need no null.
	huma.DefaultArrayNullable = false

	cfg := huma.DefaultConfig("Dokploy API", "2.0.0")
	cfg.Servers = []*huma.Server{{URL: Prefix}}
	// Drops the $schema link huma adds to every body; tRPC responses never had it.
	cfg.CreateHooks = nil
	cfg.Components.SecuritySchemes = map[string]*huma.SecurityScheme{
		"apiKey":  {Type: "apiKey", In: "header", Name: "x-api-key"},
		"session": {Type: "apiKey", In: "cookie", Name: "better-auth.session_token"},
	}

	a := &API{huma: humachi.New(r, cfg), queries: queries, auth: authClient, isCloud: isCloud}
	a.registerHealth()
	a.registerUser()
	a.registerOrganization()
	a.registerSettings()
	a.registerSSHKey()
	a.registerRegistry()
	return a.huma
}

// OpenAPI builds the spec without a database or Node, to generate the frontend client.
func OpenAPI() *huma.OpenAPI {
	return New(chi.NewRouter(), nil, nil, false).OpenAPI()
}

type policy struct {
	// The tRPC path is in PATHS_ALLOWED_WHEN_SIGN_IN_BLOCKED (apps/dokploy/server/api/trpc.ts).
	allowWhenSignInBlocked bool
	// The tRPC path is in PATHS_WITHOUT_PLAN, so Cloud skips the plan check.
	withoutPlan bool
	// withPermission(resource, action); empty for a plain protectedProcedure.
	resource, action string
	// Loads resolvePermissions for the handler even when no permission is checked.
	permissions bool
}

// protected does what tRPC's protectedProcedure and withPermission do, in the same order:
// sign-in requirement, Cloud plan, login, permission.
func (a *API) protected(p policy) func(huma.Context, func(huma.Context)) {
	needsAccess := p.resource != "" || p.permissions || (a.isCloud && !p.withoutPlan)
	return func(ctx huma.Context, next func(huma.Context)) {
		r, _ := humachi.Unwrap(ctx)
		check := ""
		if p.resource != "" {
			check = p.resource + ":" + p.action
		}
		res, err := a.auth.Resolve(ctx.Context(), r, needsAccess, check)
		loggedIn := res.Session != nil && res.User != nil
		switch {
		case err != nil:
			_ = huma.WriteErr(a.huma, ctx, http.StatusBadGateway, "Could not verify the session", err)
		case res.RateLimited != nil:
			if s := res.RateLimited.RetryAfterSeconds; s != nil {
				ctx.SetHeader("Retry-After", strconv.Itoa(*s))
			}
			_ = huma.WriteErr(a.huma, ctx, http.StatusTooManyRequests, "Rate limit exceeded")
		case res.Session != nil && res.Session.SignInBlock != nil && !p.allowWhenSignInBlocked:
			_ = huma.WriteErr(a.huma, ctx, http.StatusForbidden, *res.Session.SignInBlock)
		case !p.withoutPlan && res.PlanAccess != nil && !*res.PlanAccess:
			_ = huma.WriteErr(a.huma, ctx, http.StatusForbidden, "Subscribe to a plan in Settings → Billing to use Dokploy")
		case !loggedIn:
			_ = huma.WriteErr(a.huma, ctx, http.StatusUnauthorized, "Unauthorized")
		case res.Denied != nil:
			_ = huma.WriteErr(a.huma, ctx, http.StatusUnauthorized, *res.Denied)
		default:
			next(huma.WithContext(ctx, auth.WithResult(ctx.Context(), res)))
		}
	}
}

// public does what tRPC's publicProcedure does: the session is looked up but not required.
func (a *API) public(ctx huma.Context, next func(huma.Context)) {
	r, _ := humachi.Unwrap(ctx)
	res, err := a.auth.Resolve(ctx.Context(), r, false, "")
	if err != nil {
		_ = huma.WriteErr(a.huma, ctx, http.StatusBadGateway, "Could not verify the session", err)
		return
	}
	next(huma.WithContext(ctx, auth.WithResult(ctx.Context(), res)))
}
