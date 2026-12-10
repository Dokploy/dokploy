package server_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/dokploy/dokploy/apps/server-go/internal/db"
	"github.com/dokploy/dokploy/apps/server-go/internal/server"
)

// fakeNode stands in for the Node server: it answers the internal session endpoint with a fixed
// body and records everything else as proxied.
type fakeNode struct {
	*httptest.Server
	session      atomic.Value
	sessionCalls atomic.Int32
	lastCookie   atomic.Value
	lastQuery    atomic.Value
	proxied      atomic.Int32
}

func newFakeNode(t *testing.T) *fakeNode {
	f := &fakeNode{}
	f.session.Store(`{"session":null,"user":null}`)
	f.lastCookie.Store("")
	f.lastQuery.Store("")
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/internal/session" {
			f.sessionCalls.Add(1)
			f.lastCookie.Store(r.Header.Get("Cookie"))
			f.lastQuery.Store(r.URL.RawQuery)
			_, _ = io.WriteString(w, f.session.Load().(string))
			return
		}
		f.proxied.Add(1)
		_, _ = io.WriteString(w, "node:"+r.URL.Path)
	}))
	t.Cleanup(f.Close)
	return f
}

func newHandler(t *testing.T, node *fakeNode, queries *db.Queries, isCloud bool) http.Handler {
	u, _ := url.Parse(node.URL)
	return server.New(server.Options{NodeUpstream: u, Queries: queries, IsCloud: isCloud})
}

func get(h http.Handler, path string, header map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, path, nil)
	for k, v := range header {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestUnknownRoutesGoToNode(t *testing.T) {
	node := newFakeNode(t)
	h := newHandler(t, node, nil, false)
	for _, p := range []string{"/", "/dashboard/projects", "/api/trpc/project.all", "/api/auth/get-session", "/api/project.all"} {
		rec := get(h, p, nil)
		if rec.Body.String() != "node:"+p {
			t.Errorf("%s: got %q", p, rec.Body.String())
		}
	}
}

func TestInternalRoutesAreNotReachableThroughGo(t *testing.T) {
	node := newFakeNode(t)
	h := newHandler(t, node, nil, false)
	rec := get(h, "/api/internal/session", nil)
	if rec.Code != http.StatusNotFound || node.proxied.Load() != 0 || node.sessionCalls.Load() != 0 {
		t.Errorf("status %d, proxied %d, session calls %d", rec.Code, node.proxied.Load(), node.sessionCalls.Load())
	}
}

func TestHealthAndOpenAPI(t *testing.T) {
	node := newFakeNode(t)
	h := newHandler(t, node, nil, false)
	rec := get(h, "/api/v2/health", nil)
	var health struct{ OK bool }
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &health) != nil || !health.OK {
		t.Errorf("health: %d %s", rec.Code, rec.Body.String())
	}
	rec = get(h, "/api/v2/openapi.json", nil)
	if rec.Code != 200 {
		t.Fatalf("openapi: %d", rec.Code)
	}
	if rec.Header().Get("X-Frame-Options") != "DENY" {
		t.Error("security headers missing on Go routes")
	}
}

func TestUserGetAuthErrors(t *testing.T) {
	node := newFakeNode(t)
	h := newHandler(t, node, nil, false)

	rec := get(h, "/api/v2/user", map[string]string{"Cookie": "better-auth.session_token=abc"})
	if rec.Code != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", rec.Code)
	}
	if node.lastCookie.Load() != "better-auth.session_token=abc" {
		t.Errorf("cookie not forwarded to Node: %q", node.lastCookie.Load())
	}

	node.session.Store(`{"session":null,"user":null,"rateLimited":{"retryAfterSeconds":12}}`)
	rec = get(h, "/api/v2/user", map[string]string{"X-Api-Key": "k"})
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") != "12" {
		t.Errorf("rate limited: %d retry-after %q", rec.Code, rec.Header().Get("Retry-After"))
	}

	u, _ := url.Parse("http://127.0.0.1:1")
	down := server.New(server.Options{NodeUpstream: u})
	if rec := get(down, "/api/v2/user", nil); rec.Code != http.StatusBadGateway {
		t.Errorf("node down: %d", rec.Code)
	}
}

const loggedIn = `"session":{"id":"s","userId":"u","activeOrganizationId":"o"},"user":{"id":"u"}`

func TestPermissionAndPlanAreDecidedByNode(t *testing.T) {
	node := newFakeNode(t)
	node.session.Store(`{` + loggedIn + `,"planAccess":true,"denied":"unauthorized to access resource \"sshKeys\""}`)
	rec := get(newHandler(t, node, nil, false), "/api/v2/ssh-keys", nil)
	var body struct{ Detail string }
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if rec.Code != http.StatusUnauthorized || body.Detail != `unauthorized to access resource "sshKeys"` {
		t.Errorf("denied: %d %s", rec.Code, rec.Body)
	}
	if q := node.lastQuery.Load(); q != "access=1&check=sshKeys%3Aread" {
		t.Errorf("query sent to node: %q", q)
	}

	node.session.Store(`{` + loggedIn + `,"planAccess":false}`)
	if rec := get(newHandler(t, node, nil, true), "/api/v2/ssh-keys/for-apps", nil); rec.Code != http.StatusForbidden {
		t.Errorf("no plan on cloud: %d %s", rec.Code, rec.Body)
	}
}

const seedSQL = `
INSERT INTO "user" (id, "firstName", "lastName", "expirationDate", "createdAt", email, email_verified, updated_at, image)
VALUES ('gotest_u_owner', 'Ada', 'Lovelace', '2030-01-01', '1970-01-01T00:00:00.000Z', 'gotest-ada@example.com', true, now(), NULL),
       ('gotest_u_member', 'Alan', 'Turing', '2030-01-01', '2024-02-01T00:00:00.000Z', 'gotest-alan@example.com', true, now(), 'https://img/x.png');
INSERT INTO organization (id, name, created_at, owner_id) VALUES ('gotest_org', 'Acme', now(), 'gotest_u_owner');
INSERT INTO member (id, organization_id, user_id, role, created_at, "canCreateProjects", "accesedProjects")
VALUES ('gotest_m_owner', 'gotest_org', 'gotest_u_owner', 'owner', '2024-03-04 05:06:07.891234', false, ARRAY[]::text[]),
       ('gotest_m_member', 'gotest_org', 'gotest_u_member', 'member', '2024-03-05 00:00:00', true, ARRAY['p1','p2']);
INSERT INTO apikey (id, name, prefix, key, enabled, expires_at, created_at, updated_at, reference_id)
VALUES ('gotest_k1', 'ci', 'dok_', 'hashed', true, NULL, '2024-04-01 10:00:00.5', now(), 'gotest_u_member');
`

// seededQueries needs a migrated, disposable database. Its rows use a gotest_ prefix and are the
// only ones it deletes.
func seededQueries(t *testing.T) *db.Queries {
	dsn := os.Getenv("DOKPLOY_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("DOKPLOY_TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	cleanup := func() {
		_, _ = pool.Exec(ctx, `DELETE FROM apikey WHERE id='gotest_k1'; DELETE FROM member WHERE organization_id='gotest_org';
			DELETE FROM organization WHERE id='gotest_org'; DELETE FROM "user" WHERE id IN ('gotest_u_owner','gotest_u_member');`)
	}
	cleanup()
	if _, err := pool.Exec(ctx, seedSQL); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(cleanup)
	var configuredOwner *string
	_ = pool.QueryRow(ctx, `SELECT "instanceOwnerId" FROM "webServerSettings" ORDER BY created_at LIMIT 1`).Scan(&configuredOwner)
	instanceOwnerConfigured = configuredOwner != nil
	return db.New(pool)
}

// When the database already names an instance owner, the seeded owner cannot be it.
var instanceOwnerConfigured bool

func TestUserGetReturnsTheActiveMembership(t *testing.T) {
	queries := seededQueries(t)
	node := newFakeNode(t)
	h := newHandler(t, node, queries, false)

	node.session.Store(`{"session":{"id":"s1","userId":"gotest_u_member","activeOrganizationId":"gotest_org","signInBlock":"TWO_FACTOR_REQUIRED"},"user":{"id":"gotest_u_member","email":"alan@example.com","role":"member"}}`)
	rec := get(h, "/api/v2/user", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	var got map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	delete(got, "$schema")
	want := map[string]any{
		"id": "gotest_m_member", "organizationId": "gotest_org", "userId": "gotest_u_member", "role": "member",
		"createdAt": "2024-03-05T00:00:00.000Z", "teamId": nil, "isDefault": false,
		"canCreateProjects": true, "canAccessToSSHKeys": false, "canCreateServices": false,
		"canDeleteProjects": false, "canDeleteServices": false, "canAccessToDocker": false,
		"canAccessToAPI": false, "canAccessToGitProviders": false, "canAccessToTraefikFiles": false,
		"canDeleteEnvironments": false, "canCreateEnvironments": false,
		"accessedProjects": []any{"p1", "p2"}, "accessedEnvironments": []any{}, "accessedServices": []any{},
		"accessedGitProviders": []any{}, "accessedServers": []any{},
		"user": map[string]any{
			"id": "gotest_u_member", "firstName": "Alan", "lastName": "Turing", "email": "gotest-alan@example.com",
			"image": "https://img/x.png", "allowImpersonation": false, "twoFactorEnabled": false,
			"stripeCustomerId": nil, "stripeSubscriptionId": nil, "serversQuantity": float64(0),
			"isEnterpriseCloud": false, "sendInvoiceNotifications": false,
			"apiKeys": []any{map[string]any{
				"id": "gotest_k1", "name": "ci", "prefix": "dok_", "enabled": true, "expiresAt": nil,
				"createdAt": "2024-04-01T10:00:00.500Z",
			}},
		},
		"isInstanceOwner": false,
		// A blocked member still gets user.get, as in PATHS_ALLOWED_WHEN_SIGN_IN_BLOCKED.
		"signInBlock": "TWO_FACTOR_REQUIRED",
	}
	gotJSON, _ := json.Marshal(got)
	wantJSON, _ := json.Marshal(want)
	if string(gotJSON) != string(wantJSON) {
		t.Errorf("body mismatch\n got: %s\nwant: %s", gotJSON, wantJSON)
	}
}

func TestUserGetInstanceOwnerAndMissingMembership(t *testing.T) {
	queries := seededQueries(t)
	node := newFakeNode(t)

	node.session.Store(`{"session":{"id":"s2","userId":"gotest_u_owner","activeOrganizationId":"gotest_org","signInBlock":null},"user":{"id":"gotest_u_owner","email":"ada@example.com","role":"owner"}}`)
	rec := get(newHandler(t, node, queries, false), "/api/v2/user", nil)
	var got struct {
		IsInstanceOwner bool   `json:"isInstanceOwner"`
		CreatedAt       string `json:"createdAt"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &got)
	if got.IsInstanceOwner == instanceOwnerConfigured {
		t.Errorf("isInstanceOwner = %v with an instance owner configured = %v: %s", got.IsInstanceOwner, instanceOwnerConfigured, rec.Body.String())
	}
	if got.CreatedAt != "2024-03-04T05:06:07.891Z" {
		t.Errorf("createdAt = %q, want millisecond precision like Date.toISOString", got.CreatedAt)
	}

	rec = get(newHandler(t, node, queries, true), "/api/v2/user", nil)
	_ = json.Unmarshal(rec.Body.Bytes(), &got)
	if got.IsInstanceOwner {
		t.Error("Cloud never reports an instance owner")
	}

	node.session.Store(`{"session":{"id":"s3","userId":"gotest_u_owner","activeOrganizationId":"other_org"},"user":{"id":"gotest_u_owner","email":"ada@example.com","role":"owner"}}`)
	rec = get(newHandler(t, node, queries, false), "/api/v2/user", nil)
	if rec.Code != http.StatusNotFound {
		t.Errorf("missing membership: %d %q", rec.Code, rec.Body.String())
	}
}
