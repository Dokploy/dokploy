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

type APIKey struct {
	ID        string     `json:"id"`
	Name      *string    `json:"name"`
	Prefix    *string    `json:"prefix"`
	Enabled   *bool      `json:"enabled"`
	ExpiresAt *Timestamp `json:"expiresAt"`
	CreatedAt Timestamp  `json:"createdAt"`
}

type MemberUser struct {
	ID                       string   `json:"id"`
	FirstName                string   `json:"firstName"`
	LastName                 string   `json:"lastName"`
	Email                    string   `json:"email"`
	Image                    *string  `json:"image"`
	AllowImpersonation       bool     `json:"allowImpersonation"`
	TwoFactorEnabled         bool     `json:"twoFactorEnabled"`
	StripeCustomerID         *string  `json:"stripeCustomerId"`
	StripeSubscriptionID     *string  `json:"stripeSubscriptionId"`
	ServersQuantity          int32    `json:"serversQuantity"`
	IsEnterpriseCloud        bool     `json:"isEnterpriseCloud"`
	SendInvoiceNotifications bool     `json:"sendInvoiceNotifications"`
	APIKeys                  []APIKey `json:"apiKeys"`
}

// CurrentMember has the same fields, under the same names, as tRPC user.get.
type CurrentMember struct {
	ID                      string     `json:"id"`
	OrganizationID          string     `json:"organizationId"`
	UserID                  string     `json:"userId"`
	Role                    string     `json:"role"`
	CreatedAt               *Timestamp `json:"createdAt"`
	TeamID                  *string    `json:"teamId"`
	IsDefault               bool       `json:"isDefault"`
	CanCreateProjects       bool       `json:"canCreateProjects"`
	CanAccessToSSHKeys      bool       `json:"canAccessToSSHKeys"`
	CanCreateServices       bool       `json:"canCreateServices"`
	CanDeleteProjects       bool       `json:"canDeleteProjects"`
	CanDeleteServices       bool       `json:"canDeleteServices"`
	CanAccessToDocker       bool       `json:"canAccessToDocker"`
	CanAccessToAPI          bool       `json:"canAccessToAPI"`
	CanAccessToGitProviders bool       `json:"canAccessToGitProviders"`
	CanAccessToTraefikFiles bool       `json:"canAccessToTraefikFiles"`
	CanDeleteEnvironments   bool       `json:"canDeleteEnvironments"`
	CanCreateEnvironments   bool       `json:"canCreateEnvironments"`
	AccessedProjects        []string   `json:"accessedProjects"`
	AccessedEnvironments    []string   `json:"accessedEnvironments"`
	AccessedServices        []string   `json:"accessedServices"`
	AccessedGitProviders    []string   `json:"accessedGitProviders"`
	AccessedServers         []string   `json:"accessedServers"`
	User                    MemberUser `json:"user"`
	IsInstanceOwner         bool       `json:"isInstanceOwner"`
	SignInBlock             *string    `json:"signInBlock"`
}

type GetUserOutput struct {
	Body *CurrentMember
}

func (a *API) registerUser() {
	huma.Register(a.huma, huma.Operation{
		OperationID: "user-get",
		Method:      http.MethodGet,
		Path:        "/user",
		Summary:     "Current user's membership in the active organization",
		// huma cannot describe a nullable object, so the empty result tRPC returns as undefined is a 404 here.
		Description: "Equivalent of the tRPC procedure user.get. Answers 404 when the caller is not a member of the active organization, where tRPC returns undefined.",
		Tags:        []string{"user"},
		Security:    []map[string][]string{{"session": {}}, {"apiKey": {}}},
		Middlewares: huma.Middlewares{a.protected(procedurePolicy{allowWhenSignInBlocked: true, withoutPlan: true})},
		Errors:      []int{http.StatusUnauthorized, http.StatusNotFound, http.StatusTooManyRequests},
	}, a.getUser)
}

func (a *API) getUser(ctx context.Context, _ *struct{}) (*GetUserOutput, error) {
	session, _ := auth.FromContext(ctx)
	userID := session.User.ID

	row, err := a.queries.GetMemberWithUser(ctx, db.GetMemberWithUserParams{
		UserID:         userID,
		OrganizationID: session.Session.ActiveOrganizationID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, huma.Error404NotFound("Not a member of the active organization")
	}
	if err != nil {
		return nil, err
	}

	keys, err := a.queries.ListUserAPIKeys(ctx, userID)
	if err != nil {
		return nil, err
	}
	apiKeys := make([]APIKey, 0, len(keys))
	for _, k := range keys {
		created := timestampPtr(k.CreatedAt)
		apiKeys = append(apiKeys, APIKey{
			ID:        k.ID,
			Name:      textPtr(k.Name),
			Prefix:    textPtr(k.Prefix),
			Enabled:   boolPtr(k.Enabled),
			ExpiresAt: timestampPtr(k.ExpiresAt),
			CreatedAt: *created,
		})
	}

	isOwner := false
	if !a.isCloud {
		if isOwner, err = a.isInstanceOwner(ctx, userID); err != nil {
			return nil, err
		}
	}

	m := row.Member
	return &GetUserOutput{Body: &CurrentMember{
		ID:                      m.ID,
		OrganizationID:          m.OrganizationID,
		UserID:                  m.UserID,
		Role:                    m.Role,
		CreatedAt:               timestampPtr(m.CreatedAt),
		TeamID:                  textPtr(m.TeamID),
		IsDefault:               m.IsDefault,
		CanCreateProjects:       m.CanCreateProjects,
		CanAccessToSSHKeys:      m.CanAccessToSSHKeys,
		CanCreateServices:       m.CanCreateServices,
		CanDeleteProjects:       m.CanDeleteProjects,
		CanDeleteServices:       m.CanDeleteServices,
		CanAccessToDocker:       m.CanAccessToDocker,
		CanAccessToAPI:          m.CanAccessToAPI,
		CanAccessToGitProviders: m.CanAccessToGitProviders,
		CanAccessToTraefikFiles: m.CanAccessToTraefikFiles,
		CanDeleteEnvironments:   m.CanDeleteEnvironments,
		CanCreateEnvironments:   m.CanCreateEnvironments,
		AccessedProjects:        nonNil(m.AccesedProjects),
		AccessedEnvironments:    nonNil(m.AccessedEnvironments),
		AccessedServices:        nonNil(m.AccesedServices),
		AccessedGitProviders:    nonNil(m.AccessedGitProviders),
		AccessedServers:         nonNil(m.AccessedServers),
		User: MemberUser{
			ID:                       row.UserID,
			FirstName:                row.UserFirstName,
			LastName:                 row.UserLastName,
			Email:                    row.UserEmail,
			Image:                    textPtr(row.UserImage),
			AllowImpersonation:       row.UserAllowImpersonation,
			TwoFactorEnabled:         row.UserTwoFactorEnabled,
			StripeCustomerID:         textPtr(row.UserStripeCustomerID),
			StripeSubscriptionID:     textPtr(row.UserStripeSubscriptionID),
			ServersQuantity:          row.UserServersQuantity,
			IsEnterpriseCloud:        row.UserIsEnterpriseCloud,
			SendInvoiceNotifications: row.UserSendInvoiceNotifications,
			APIKeys:                  apiKeys,
		},
		IsInstanceOwner: isOwner,
		SignInBlock:     session.Session.SignInBlock,
	}}, nil
}

// Mirrors isInstanceOwner in packages/server/src/services/admin.ts.
func (a *API) isInstanceOwner(ctx context.Context, userID string) (bool, error) {
	ownerID, err := a.queries.GetInstanceOwnerIDFromSettings(ctx)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return false, err
	}
	if ownerID.Valid {
		return ownerID.String == userID, nil
	}
	first, err := a.queries.GetFirstOwnerID(ctx)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return first == userID, nil
}
