package api

import (
	"context"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
)

func (a *API) registerSettings() {
	huma.Register(a.huma, huma.Operation{
		OperationID: "settings-is-cloud",
		Method:      http.MethodGet,
		Path:        "/settings/is-cloud",
		Summary:     "Whether this is Dokploy Cloud",
		Description: "Equivalent of the tRPC procedure settings.isCloud.",
		Tags:        []string{"settings"},
	}, func(ctx context.Context, _ *struct{}) (*BoolOutput, error) {
		return &BoolOutput{Body: a.isCloud}, nil
	})
}
