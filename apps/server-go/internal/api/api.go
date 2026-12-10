package api

import (
	"log/slog"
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

func init() {
	// Handlers always return [] for empty lists, so the generated TypeScript types need no null.
	huma.DefaultArrayNullable = false
}

func Config() huma.Config {
	cfg := huma.DefaultConfig("Dokploy API", "2.0.0")
	// Drops the $schema link huma adds to every body, which tRPC responses never had.
	cfg.CreateHooks = nil
	cfg.Servers = []*huma.Server{{URL: Prefix}}
	cfg.OpenAPIPath = "/openapi"
	cfg.DocsPath = "/docs"
	cfg.SchemasPath = "/schemas"
	cfg.Components.SecuritySchemes = map[string]*huma.SecurityScheme{
		"apiKey":  {Type: "apiKey", In: "header", Name: "x-api-key"},
		"session": {Type: "apiKey", In: "cookie", Name: "better-auth.session_token"},
	}
	return cfg
}

// Mount registers every Go-served operation on r, which must be mounted at Prefix.
func Mount(r chi.Router, queries *db.Queries, authClient *auth.Client, isCloud bool) huma.API {
	a := &API{
		huma:    humachi.New(r, Config()),
		queries: queries,
		auth:    authClient,
		isCloud: isCloud,
	}
	a.registerHealth()
	a.registerUser()
	return a.huma
}

// OpenAPI builds the spec without a database or Node, for generating the frontend client.
func OpenAPI() *huma.OpenAPI {
	a := &API{huma: humachi.New(chi.NewRouter(), Config())}
	a.registerHealth()
	a.registerUser()
	return a.huma.OpenAPI()
}

type procedurePolicy struct {
	// Mirrors PATHS_ALLOWED_WHEN_SIGN_IN_BLOCKED in apps/dokploy/server/api/trpc.ts.
	allowWhenSignInBlocked bool
	// Mirrors PATHS_WITHOUT_PLAN: true when the tRPC procedure skips the Cloud plan check.
	withoutPlan bool
}

// protected reproduces protectedProcedure: sign-in requirement, Cloud plan, then authentication.
func (a *API) protected(policy procedurePolicy) func(huma.Context, func(huma.Context)) {
	if !policy.withoutPlan && a.isCloud {
		// hasPlanAccess is not ported yet; refusing to start beats serving without the check.
		panic("api: operation needs the Cloud plan check, which is not ported to Go yet")
	}
	return func(ctx huma.Context, next func(huma.Context)) {
		r, _ := humachi.Unwrap(ctx)
		result, err := a.auth.Resolve(ctx.Context(), r)
		if err != nil {
			slog.Error("session lookup failed", "err", err)
			_ = huma.WriteErr(a.huma, ctx, http.StatusBadGateway, "Could not verify the session")
			return
		}
		if result.RateLimited != nil {
			if s := result.RateLimited.RetryAfterSeconds; s != nil {
				ctx.SetHeader("Retry-After", strconv.Itoa(*s))
			}
			_ = huma.WriteErr(a.huma, ctx, http.StatusTooManyRequests, "Rate limit exceeded")
			return
		}
		if result.Session != nil && result.Session.SignInBlock != nil && *result.Session.SignInBlock != "" &&
			!policy.allowWhenSignInBlocked {
			_ = huma.WriteErr(a.huma, ctx, http.StatusForbidden, *result.Session.SignInBlock)
			return
		}
		if !result.Authenticated() {
			_ = huma.WriteErr(a.huma, ctx, http.StatusUnauthorized, "Unauthorized")
			return
		}
		next(huma.WithContext(ctx, auth.WithResult(ctx.Context(), result)))
	}
}
