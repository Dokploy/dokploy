package api

import (
	"context"
	"net/http"

	"github.com/danielgtaylor/huma/v2"

	"github.com/dokploy/dokploy/apps/server-go/internal/auth"
)

type SSHKey struct {
	SSHKeyID       string  `json:"sshKeyId"`
	PublicKey      string  `json:"publicKey"`
	Name           string  `json:"name"`
	Description    *string `json:"description"`
	CreatedAt      string  `json:"createdAt"`
	LastUsedAt     *string `json:"lastUsedAt"`
	OrganizationID string  `json:"organizationId"`
}

type SSHKeyName struct {
	SSHKeyID string `json:"sshKeyId"`
	Name     string `json:"name"`
}

type ListSSHKeysOutput struct{ Body []SSHKey }

type ListSSHKeyNamesOutput struct{ Body []SSHKeyName }

func (a *API) registerSSHKey() {
	huma.Register(a.huma, huma.Operation{
		OperationID: "ssh-key-all",
		Method:      http.MethodGet,
		Path:        "/ssh-keys",
		Summary:     "SSH keys of the active organization, without private keys",
		Description: "Equivalent of the tRPC procedure sshKey.all.",
		Tags:        []string{"ssh-key"},
		Middlewares: huma.Middlewares{a.protected(policy{resource: "sshKeys", action: "read"})},
	}, func(ctx context.Context, _ *struct{}) (*ListSSHKeysOutput, error) {
		rows, err := a.queries.ListSSHKeys(ctx, auth.FromContext(ctx).Session.ActiveOrganizationID)
		if err != nil {
			return nil, err
		}
		out := make([]SSHKey, len(rows))
		for i, r := range rows {
			out[i] = SSHKey{
				SSHKeyID:       r.SshKeyId,
				PublicKey:      r.PublicKey,
				Name:           r.Name,
				Description:    textPtr(r.Description),
				CreatedAt:      r.CreatedAt,
				LastUsedAt:     textPtr(r.LastUsedAt),
				OrganizationID: r.OrganizationId,
			}
		}
		return &ListSSHKeysOutput{Body: out}, nil
	})

	huma.Register(a.huma, huma.Operation{
		OperationID: "ssh-key-all-for-apps",
		Method:      http.MethodGet,
		Path:        "/ssh-keys/for-apps",
		Summary:     "Id and name of the active organization's SSH keys",
		Description: "Equivalent of the tRPC procedure sshKey.allForApps.",
		Tags:        []string{"ssh-key"},
		Middlewares: huma.Middlewares{a.protected(policy{})},
	}, func(ctx context.Context, _ *struct{}) (*ListSSHKeyNamesOutput, error) {
		rows, err := a.queries.ListSSHKeys(ctx, auth.FromContext(ctx).Session.ActiveOrganizationID)
		if err != nil {
			return nil, err
		}
		out := make([]SSHKeyName, len(rows))
		for i, r := range rows {
			out[i] = SSHKeyName{SSHKeyID: r.SshKeyId, Name: r.Name}
		}
		return &ListSSHKeyNamesOutput{Body: out}, nil
	})
}
