package api

import "github.com/dokploy/dokploy/apps/server-go/internal/db"

// Member is a row of the member table with drizzle's field names.
type Member struct {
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
}

func toMember(m db.Member) Member {
	return Member{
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
	}
}
