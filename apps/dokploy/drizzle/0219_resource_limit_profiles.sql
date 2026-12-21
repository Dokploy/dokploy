CREATE TABLE "resource_limit_profile" (
	"resourceLimitProfileId" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"organizationId" text NOT NULL,
	"appliesToLocalServer" boolean DEFAULT false NOT NULL,
	"limits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"createdAt" text NOT NULL,
	CONSTRAINT "resource_limit_profile_org_name_unique" UNIQUE("organizationId","name")
);
--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "resourceLimitsOverride" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "compose" ADD COLUMN "resourceLimitsOverride" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "compose" ADD COLUMN "overrideMemoryLimit" text;--> statement-breakpoint
ALTER TABLE "compose" ADD COLUMN "overrideCpuLimit" text;--> statement-breakpoint
ALTER TABLE "libsql" ADD COLUMN "resourceLimitsOverride" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mariadb" ADD COLUMN "resourceLimitsOverride" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mongo" ADD COLUMN "resourceLimitsOverride" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mysql" ADD COLUMN "resourceLimitsOverride" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "postgres" ADD COLUMN "resourceLimitsOverride" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "redis" ADD COLUMN "resourceLimitsOverride" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "server" ADD COLUMN "resourceLimitProfileId" text;--> statement-breakpoint
ALTER TABLE "resource_limit_profile" ADD CONSTRAINT "resource_limit_profile_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "resource_limit_profile_local_server_unique" ON "resource_limit_profile" USING btree ("organizationId") WHERE "resource_limit_profile"."appliesToLocalServer";--> statement-breakpoint
ALTER TABLE "server" ADD CONSTRAINT "server_resourceLimitProfileId_resource_limit_profile_resourceLimitProfileId_fk" FOREIGN KEY ("resourceLimitProfileId") REFERENCES "public"."resource_limit_profile"("resourceLimitProfileId") ON DELETE set null ON UPDATE no action;