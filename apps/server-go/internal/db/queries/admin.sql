-- name: GetInstanceOwnerIDFromSettings :one
SELECT "instanceOwnerId"
FROM "webServerSettings"
ORDER BY created_at ASC
LIMIT 1;

-- name: GetFirstOwnerID :one
SELECT m.user_id
FROM member m
JOIN "user" u ON u.id = m.user_id
WHERE m.role = 'owner'
ORDER BY u."createdAt" ASC
LIMIT 1;
