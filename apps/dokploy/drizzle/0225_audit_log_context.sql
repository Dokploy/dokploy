DROP INDEX "auditLog_organizationId_idx";--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "status" text DEFAULT 'success' NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "operation" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "ip" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "user_agent" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "auth_method" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "auth_client_id" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "auth_client_name" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "impersonated_by" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "changes" jsonb;--> statement-breakpoint
CREATE INDEX "auditLog_organizationId_createdAt_idx" ON "audit_log" USING btree ("organization_id","created_at");