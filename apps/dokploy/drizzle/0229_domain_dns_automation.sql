ALTER TABLE "domain" ADD COLUMN "dnsProviderId" text;--> statement-breakpoint
ALTER TABLE "domain" ADD COLUMN "dns" jsonb;--> statement-breakpoint
ALTER TABLE "webServerSettings" ADD COLUMN "dnsProviderId" text;--> statement-breakpoint
ALTER TABLE "webServerSettings" ADD COLUMN "dns" jsonb;--> statement-breakpoint
ALTER TABLE "domain" ADD CONSTRAINT "domain_dnsProviderId_dns_provider_dnsProviderId_fk" FOREIGN KEY ("dnsProviderId") REFERENCES "public"."dns_provider"("dnsProviderId") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webServerSettings" ADD CONSTRAINT "webServerSettings_dnsProviderId_dns_provider_dnsProviderId_fk" FOREIGN KEY ("dnsProviderId") REFERENCES "public"."dns_provider"("dnsProviderId") ON DELETE set null ON UPDATE no action;