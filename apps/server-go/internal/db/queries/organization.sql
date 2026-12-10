-- name: ListUserOrganizations :many
SELECT sqlc.embed(o)
FROM organization o
WHERE EXISTS (SELECT 1 FROM member m WHERE m.organization_id = o.id AND m.user_id = $1);

-- name: ListUserMemberships :many
SELECT sqlc.embed(m) FROM member m WHERE m.user_id = $1;

-- name: GetOrganization :one
SELECT sqlc.embed(o) FROM organization o WHERE o.id = $1;
