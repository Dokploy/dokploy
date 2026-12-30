ALTER TYPE "public"."notificationType" ADD VALUE 'mailkube' BEFORE 'gotify';--> statement-breakpoint
CREATE TABLE "mailkube" (
	"mailkubeId" text PRIMARY KEY NOT NULL,
	"apiKey" text NOT NULL,
	"fromAddress" text NOT NULL,
	"toAddress" text[] NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "mailkubeId" text;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_mailkubeId_mailkube_mailkubeId_fk" FOREIGN KEY ("mailkubeId") REFERENCES "public"."mailkube"("mailkubeId") ON DELETE cascade ON UPDATE no action;