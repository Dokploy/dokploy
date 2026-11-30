ALTER TABLE "application" ADD COLUMN IF NOT EXISTS "shmSize" text;--> statement-breakpoint
ALTER TABLE "mariadb" ADD COLUMN IF NOT EXISTS "shmSize" text;--> statement-breakpoint
ALTER TABLE "mongo" ADD COLUMN IF NOT EXISTS "shmSize" text;--> statement-breakpoint
ALTER TABLE "mysql" ADD COLUMN IF NOT EXISTS "shmSize" text;--> statement-breakpoint
ALTER TABLE "postgres" ADD COLUMN IF NOT EXISTS "shmSize" text;--> statement-breakpoint
ALTER TABLE "redis" ADD COLUMN IF NOT EXISTS "shmSize" text;