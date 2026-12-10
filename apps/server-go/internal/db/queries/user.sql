-- name: GetMemberWithUser :one
SELECT
    sqlc.embed(m),
    u.id AS user_id,
    u."firstName" AS user_first_name,
    u."lastName" AS user_last_name,
    u.email AS user_email,
    u.image AS user_image,
    u."allowImpersonation" AS user_allow_impersonation,
    u.two_factor_enabled AS user_two_factor_enabled,
    u."stripeCustomerId" AS user_stripe_customer_id,
    u."stripeSubscriptionId" AS user_stripe_subscription_id,
    u."serversQuantity" AS user_servers_quantity,
    u."isEnterpriseCloud" AS user_is_enterprise_cloud,
    u."sendInvoiceNotifications" AS user_send_invoice_notifications
FROM member m
JOIN "user" u ON u.id = m.user_id
WHERE m.user_id = $1 AND m.organization_id = $2
LIMIT 1;

-- name: ListUserAPIKeys :many
SELECT id, name, prefix, enabled, expires_at, created_at
FROM apikey
WHERE reference_id = $1
ORDER BY created_at, id;

-- name: GetCredentialPassword :one
SELECT password FROM account WHERE user_id = $1 AND provider_id = 'credential' LIMIT 1;
