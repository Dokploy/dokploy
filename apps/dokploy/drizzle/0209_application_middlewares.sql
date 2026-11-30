CREATE TABLE "middleware" (
	"middlewareId" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"config" jsonb NOT NULL,
	"uniqueConfigKey" serial NOT NULL,
	"createdAt" text NOT NULL,
	"applicationId" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "middleware" ADD CONSTRAINT "middleware_applicationId_application_applicationId_fk" FOREIGN KEY ("applicationId") REFERENCES "public"."application"("applicationId") ON DELETE cascade ON UPDATE no action;