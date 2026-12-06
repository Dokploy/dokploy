CREATE TABLE "application_runtime" (
	"applicationId" text PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"runningReplicas" integer,
	"desiredReplicas" integer,
	"error" text,
	"observedAt" timestamp with time zone,
	"checkedAt" timestamp with time zone NOT NULL,
	"downSince" timestamp with time zone,
	"downNotified" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "appAvailability" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "application_runtime" ADD CONSTRAINT "application_runtime_applicationId_application_applicationId_fk" FOREIGN KEY ("applicationId") REFERENCES "public"."application"("applicationId") ON DELETE cascade ON UPDATE no action;