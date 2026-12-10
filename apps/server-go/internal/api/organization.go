package api

import (
	"context"
	"errors"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
	"github.com/jackc/pgx/v5"

	"github.com/dokploy/dokploy/apps/server-go/internal/auth"
	"github.com/dokploy/dokploy/apps/server-go/internal/db"
)

// Organization is a row of the organization table with drizzle's field names.
type Organization struct {
	ID                                 string     `json:"id"`
	Name                               string     `json:"name"`
	Slug                               *string    `json:"slug"`
	Logo                               *string    `json:"logo"`
	CreatedAt                          *Timestamp `json:"createdAt"`
	Metadata                           *string    `json:"metadata"`
	DefaultRole                        *string    `json:"defaultRole"`
	RequireSensitiveActionVerification bool       `json:"requireSensitiveActionVerification"`
	SignInRequirement                  string     `json:"signInRequirement"`
	OwnerID                            string     `json:"ownerId"`
}

type OrganizationWithMembers struct {
	Organization
	// Only the caller's own membership, as in tRPC organization.all.
	Members []Member `json:"members"`
}

func toOrganization(o db.Organization) Organization {
	return Organization{
		ID:                                 o.ID,
		Name:                               o.Name,
		Slug:                               textPtr(o.Slug),
		Logo:                               textPtr(o.Logo),
		CreatedAt:                          timestampPtr(o.CreatedAt),
		Metadata:                           textPtr(o.Metadata),
		DefaultRole:                        textPtr(o.DefaultRole),
		RequireSensitiveActionVerification: o.RequireSensitiveActionVerification,
		SignInRequirement:                  o.SignInRequirement,
		OwnerID:                            o.OwnerID,
	}
}

type ListOrganizationsOutput struct {
	Body []OrganizationWithMembers
}

type ActiveOrganizationOutput struct {
	Body *Organization
}

func (a *API) registerOrganization() {
	allowed := a.protected(policy{allowWhenSignInBlocked: true, withoutPlan: true})

	huma.Register(a.huma, huma.Operation{
		OperationID: "organization-all",
		Method:      http.MethodGet,
		Path:        "/organizations",
		Summary:     "Organizations the caller belongs to",
		Description: "Equivalent of the tRPC procedure organization.all.",
		Tags:        []string{"organization"},
		Middlewares: huma.Middlewares{allowed},
	}, func(ctx context.Context, _ *struct{}) (*ListOrganizationsOutput, error) {
		userID := auth.FromContext(ctx).User.ID
		orgs, err := a.queries.ListUserOrganizations(ctx, userID)
		if err != nil {
			return nil, err
		}
		memberships, err := a.queries.ListUserMemberships(ctx, userID)
		if err != nil {
			return nil, err
		}
		out := &ListOrganizationsOutput{Body: []OrganizationWithMembers{}}
		for _, row := range orgs {
			org := OrganizationWithMembers{Organization: toOrganization(row.Organization), Members: []Member{}}
			for _, m := range memberships {
				if m.Member.OrganizationID == org.ID {
					org.Members = append(org.Members, toMember(m.Member))
				}
			}
			out.Body = append(out.Body, org)
		}
		return out, nil
	})

	huma.Register(a.huma, huma.Operation{
		OperationID: "organization-active",
		Method:      http.MethodGet,
		Path:        "/organizations/active",
		Summary:     "The caller's active organization",
		Description: "Equivalent of the tRPC procedure organization.active. Answers 404 where tRPC returns null.",
		Tags:        []string{"organization"},
		Middlewares: huma.Middlewares{allowed},
	}, func(ctx context.Context, _ *struct{}) (*ActiveOrganizationOutput, error) {
		orgID := auth.FromContext(ctx).Session.ActiveOrganizationID
		row, err := a.queries.GetOrganization(ctx, orgID)
		if orgID == "" || errors.Is(err, pgx.ErrNoRows) {
			return nil, huma.Error404NotFound("No active organization")
		}
		if err != nil {
			return nil, err
		}
		org := toOrganization(row.Organization)
		return &ActiveOrganizationOutput{Body: &org}, nil
	})
}
