package api

import (
	"context"
	"net/http"

	"github.com/danielgtaylor/huma/v2"

	"github.com/dokploy/dokploy/apps/server-go/internal/auth"
)

type Registry struct {
	RegistryID     string  `json:"registryId"`
	RegistryName   string  `json:"registryName"`
	ImagePrefix    *string `json:"imagePrefix"`
	Username       string  `json:"username"`
	RegistryURL    string  `json:"registryUrl"`
	CreatedAt      string  `json:"createdAt"`
	RegistryType   string  `json:"registryType" enum:"selfHosted,cloud"`
	OrganizationID string  `json:"organizationId"`
}

type ListRegistriesOutput struct{ Body []Registry }

func (a *API) registerRegistry() {
	huma.Register(a.huma, huma.Operation{
		OperationID: "registry-all",
		Method:      http.MethodGet,
		Path:        "/registries",
		Summary:     "Registries of the active organization, without passwords",
		Description: "Equivalent of the tRPC procedure registry.all.",
		Tags:        []string{"registry"},
		Middlewares: huma.Middlewares{a.protected(policy{resource: "registry", action: "read"})},
	}, func(ctx context.Context, _ *struct{}) (*ListRegistriesOutput, error) {
		rows, err := a.queries.ListRegistries(ctx, auth.FromContext(ctx).Session.ActiveOrganizationID)
		if err != nil {
			return nil, err
		}
		out := make([]Registry, len(rows))
		for i, r := range rows {
			out[i] = Registry{
				RegistryID:     r.RegistryId,
				RegistryName:   r.RegistryName,
				ImagePrefix:    textPtr(r.ImagePrefix),
				Username:       r.Username,
				RegistryURL:    r.RegistryUrl,
				CreatedAt:      r.CreatedAt,
				RegistryType:   string(r.SelfHosted),
				OrganizationID: r.OrganizationId,
			}
		}
		return &ListRegistriesOutput{Body: out}, nil
	})
}
