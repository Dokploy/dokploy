ALTER TABLE "organization" ADD COLUMN "sign_in_requirement" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "auth_method" text;--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "auth_provider_id" text;