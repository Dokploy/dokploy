ALTER TABLE "server" ALTER COLUMN "agentConfig" SET DEFAULT '{"token":"","interval":60,"retentionDays":30,"thresholds":{"cpu":0,"memory":0}}'::jsonb;--> statement-breakpoint
ALTER TABLE "webServerSettings" ALTER COLUMN "agentConfig" SET DEFAULT '{"token":"","interval":60,"retentionDays":30,"thresholds":{"cpu":0,"memory":0}}'::jsonb;--> statement-breakpoint
ALTER TABLE "account" DROP COLUMN "is2FAEnabled";--> statement-breakpoint
ALTER TABLE "account" DROP COLUMN "resetPasswordToken";--> statement-breakpoint
ALTER TABLE "account" DROP COLUMN "resetPasswordExpiresAt";--> statement-breakpoint
ALTER TABLE "account" DROP COLUMN "confirmationToken";--> statement-breakpoint
ALTER TABLE "account" DROP COLUMN "confirmationExpiresAt";--> statement-breakpoint
ALTER TABLE "application" DROP COLUMN "title";--> statement-breakpoint
ALTER TABLE "application" DROP COLUMN "enabled";--> statement-breakpoint
ALTER TABLE "application" DROP COLUMN "subtitle";--> statement-breakpoint
ALTER TABLE "certificate" DROP COLUMN "autoRenew";--> statement-breakpoint
ALTER TABLE "deployment" DROP COLUMN "isPreviewDeployment";--> statement-breakpoint
ALTER TABLE "gitea" DROP COLUMN "last_authenticated_at";--> statement-breakpoint
ALTER TABLE "preview_deployments" DROP COLUMN "expiresAt";--> statement-breakpoint
ALTER TABLE "schedule" DROP COLUMN "description";--> statement-breakpoint
ALTER TABLE "server" DROP COLUMN "description";--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "isRegistered";--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "expirationDate";--> statement-breakpoint
ALTER TABLE "webServerSettings" DROP COLUMN "cleanupCacheApplications";--> statement-breakpoint
ALTER TABLE "webServerSettings" DROP COLUMN "cleanupCacheOnPreviews";--> statement-breakpoint
ALTER TABLE "webServerSettings" DROP COLUMN "cleanupCacheOnCompose";