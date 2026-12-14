CREATE TYPE "public"."agentMetricType" AS ENUM('1m', '10m', '20m', '120m', '480m');--> statement-breakpoint
CREATE TABLE "agent_metric" (
	"id" serial PRIMARY KEY NOT NULL,
	"serverId" text,
	"type" "agentMetricType" NOT NULL,
	"info" jsonb NOT NULL,
	"host" jsonb NOT NULL,
	"containers" jsonb NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "server" ADD COLUMN "agentConfig" jsonb DEFAULT '{"url":"","token":"","interval":60,"headers":"","retentionDays":30,"thresholds":{"cpu":0,"memory":0}}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "webServerSettings" ADD COLUMN "agentConfig" jsonb DEFAULT '{"url":"","token":"","interval":60,"headers":"","retentionDays":30,"thresholds":{"cpu":0,"memory":0}}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_metric" ADD CONSTRAINT "agent_metric_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES "public"."server"("serverId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agentMetric_serverId_type_createdAt_idx" ON "agent_metric" USING btree ("serverId","type","createdAt");--> statement-breakpoint
ALTER TABLE "server" DROP COLUMN "metricsConfig";--> statement-breakpoint
ALTER TABLE "webServerSettings" DROP COLUMN "metricsConfig";