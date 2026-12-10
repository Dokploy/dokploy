-- name: ListRegistries :many
SELECT "registryId", "registryName", "imagePrefix", username, "registryUrl", "createdAt", "selfHosted", "organizationId"
FROM registry
WHERE "organizationId" = $1;
