-- name: ListSSHKeys :many
SELECT "sshKeyId", "publicKey", name, description, "createdAt", "lastUsedAt", "organizationId"
FROM "ssh-key"
WHERE "organizationId" = $1
ORDER BY "createdAt" DESC;
