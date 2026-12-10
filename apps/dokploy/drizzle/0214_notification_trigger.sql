CREATE TYPE "public"."notificationTrigger" AS ENUM('both', 'success', 'error');--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "databaseBackupOn" "notificationTrigger" DEFAULT 'both' NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "volumeBackupOn" "notificationTrigger" DEFAULT 'both' NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "dokployBackupOn" "notificationTrigger" DEFAULT 'both' NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "dockerCleanupOn" "notificationTrigger" DEFAULT 'both' NOT NULL;