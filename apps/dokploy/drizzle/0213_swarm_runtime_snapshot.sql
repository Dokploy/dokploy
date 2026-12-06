CREATE TABLE "swarm_runtime_snapshot" (
	"key" text PRIMARY KEY NOT NULL,
	"serverId" text,
	"statuses" jsonb,
	"checkedAt" timestamp with time zone NOT NULL,
	"lastSuccessfulAt" timestamp with time zone,
	CONSTRAINT "swarm_runtime_snapshot_serverId_unique" UNIQUE("serverId")
);
--> statement-breakpoint
ALTER TABLE "swarm_runtime_snapshot" ADD CONSTRAINT "swarm_runtime_snapshot_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES "public"."server"("serverId") ON DELETE cascade ON UPDATE no action;