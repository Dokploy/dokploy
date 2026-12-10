ALTER TABLE "notification" ADD COLUMN "databaseBackupSuccess" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "databaseBackupFailure" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "volumeBackupSuccess" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "volumeBackupFailure" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "dokployBackupSuccess" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "dokployBackupFailure" boolean DEFAULT true NOT NULL;--> statement-breakpoint
UPDATE "notification" SET "databaseBackupSuccess" = "databaseBackup", "databaseBackupFailure" = "databaseBackup", "volumeBackupSuccess" = "volumeBackup", "volumeBackupFailure" = "volumeBackup", "dokployBackupSuccess" = "dokployBackup", "dokployBackupFailure" = "dokployBackup";--> statement-breakpoint
ALTER TABLE "notification" DROP COLUMN "databaseBackup";--> statement-breakpoint
ALTER TABLE "notification" DROP COLUMN "volumeBackup";--> statement-breakpoint
ALTER TABLE "notification" DROP COLUMN "dokployBackup";