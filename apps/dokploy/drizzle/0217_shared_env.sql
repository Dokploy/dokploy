CREATE TABLE "shared_env" (
	"sharedEnvId" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"env" text DEFAULT '' NOT NULL,
	"environmentId" text NOT NULL,
	"createdAt" text NOT NULL,
	CONSTRAINT "shared_env_environment_name_unique" UNIQUE("environmentId","name")
);
--> statement-breakpoint
CREATE TABLE "shared_env_link" (
	"sharedEnvLinkId" text PRIMARY KEY NOT NULL,
	"sharedEnvId" text NOT NULL,
	"applicationId" text,
	"composeId" text,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "shared_env_link_application_unique" UNIQUE("sharedEnvId","applicationId"),
	CONSTRAINT "shared_env_link_compose_unique" UNIQUE("sharedEnvId","composeId"),
	CONSTRAINT "shared_env_link_one_service" CHECK (num_nonnulls("shared_env_link"."applicationId", "shared_env_link"."composeId") = 1)
);
--> statement-breakpoint
ALTER TABLE "shared_env" ADD CONSTRAINT "shared_env_environmentId_environment_environmentId_fk" FOREIGN KEY ("environmentId") REFERENCES "public"."environment"("environmentId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_env_link" ADD CONSTRAINT "shared_env_link_sharedEnvId_shared_env_sharedEnvId_fk" FOREIGN KEY ("sharedEnvId") REFERENCES "public"."shared_env"("sharedEnvId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_env_link" ADD CONSTRAINT "shared_env_link_applicationId_application_applicationId_fk" FOREIGN KEY ("applicationId") REFERENCES "public"."application"("applicationId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_env_link" ADD CONSTRAINT "shared_env_link_composeId_compose_composeId_fk" FOREIGN KEY ("composeId") REFERENCES "public"."compose"("composeId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shared_env_link_applicationId_idx" ON "shared_env_link" USING btree ("applicationId");--> statement-breakpoint
CREATE INDEX "shared_env_link_composeId_idx" ON "shared_env_link" USING btree ("composeId");