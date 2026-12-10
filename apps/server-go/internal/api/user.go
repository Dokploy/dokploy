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
	Member
	User            MemberUser `json:"user"`
	IsInstanceOwner bool       `json:"isInstanceOwner"`
	SignInBlock     *string    `json:"signInBlock"`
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
		Middlewares: huma.Middlewares{a.protected(policy{allowWhenSignInBlocked: true, withoutPlan: true})},
		Errors:      []int{http.StatusUnauthorized, http.StatusNotFound, http.StatusTooManyRequests},
	}, a.getUser)

	huma.Register(a.huma, huma.Operation{
		OperationID: "user-session",
		Method:      http.MethodGet,
		Path:        "/user/session",
		Summary:     "The caller's user and active organization ids",
		Description: "Equivalent of the tRPC procedure user.session. Answers 204 where tRPC returns null.",
		Tags:        []string{"user"},
		Middlewares: huma.Middlewares{a.public},
	}, func(ctx context.Context, _ *struct{}) (*UserSessionOutput, error) {
		res := auth.FromContext(ctx)
		if res.User == nil || res.Session == nil || res.Session.ActiveOrganizationID == "" {
			return &UserSessionOutput{Status: http.StatusNoContent}, nil
		}
		out := &UserSessionOutput{Status: http.StatusOK, Body: &UserSession{}}
		out.Body.User.ID = res.User.ID
		out.Body.Session.ActiveOrganizationID = res.Session.ActiveOrganizationID
		return out, nil
	})

	huma.Register(a.huma, huma.Operation{
		OperationID: "user-has-password",
		Method:      http.MethodGet,
		Path:        "/user/has-password",
		Summary:     "Whether the caller can sign in with a password",
		Description: "Equivalent of the tRPC procedure user.hasPassword.",
		Tags:        []string{"user"},
		Middlewares: huma.Middlewares{a.protected(policy{withoutPlan: true})},
	}, func(ctx context.Context, _ *struct{}) (*BoolOutput, error) {
		password, err := a.queries.GetCredentialPassword(ctx, auth.FromContext(ctx).User.ID)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		return &BoolOutput{Body: password.Valid && password.String != ""}, nil
	})

	huma.Register(a.huma, huma.Operation{
		OperationID: "user-permissions",
		Method:      http.MethodGet,
		Path:        "/user/permissions",
		Summary:     "Every permission the caller has in the active organization",
		Description: "Equivalent of the tRPC procedure user.getPermissions.",
		Tags:        []string{"user"},
		Middlewares: huma.Middlewares{a.protected(policy{allowWhenSignInBlocked: true, withoutPlan: true, permissions: true})},
	}, func(ctx context.Context, _ *struct{}) (*PermissionsOutput, error) {
		perms := auth.FromContext(ctx).Permissions
		// Node's resolvePermissions throws UNAUTHORIZED when the caller is not a member.
		if perms == nil {
			return nil, huma.Error401Unauthorized("Permission denied")
		}
		return &PermissionsOutput{Body: perms}, nil
	})
}

type PermissionsOutput struct {
	Body map[string]map[string]bool
}

type UserSession struct {
	User struct {
		ID string `json:"id"`
	} `json:"user"`
	Session struct {
		ActiveOrganizationID string `json:"activeOrganizationId"`
	} `json:"session"`
}

type UserSessionOutput struct {
	Status int
	Body   *UserSession
}

type BoolOutput struct {
	Body bool
}

func (a *API) getUser(ctx context.Context, _ *struct{}) (*GetUserOutput, error) {
	session := auth.FromContext(ctx)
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
		apiKeys = append(apiKeys, APIKey{
			ID:        k.ID,
			Name:      textPtr(k.Name),
			Prefix:    textPtr(k.Prefix),
			Enabled:   boolPtr(k.Enabled),
			ExpiresAt: timestampPtr(k.ExpiresAt),
			CreatedAt: Timestamp(k.CreatedAt.Time),
		})
	}

	isOwner := false
	if !a.isCloud {
		if isOwner, err = a.isInstanceOwner(ctx, userID); err != nil {
			return nil, err
		}
	}

	return &GetUserOutput{Body: &CurrentMember{
		Member: toMember(row.Member),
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
