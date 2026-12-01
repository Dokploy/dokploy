ALTER TABLE "application" ADD COLUMN "logDriverSwarm" json;--> statement-breakpoint
ALTER TABLE "libsql" ADD COLUMN "logDriverSwarm" json;--> statement-breakpoint
ALTER TABLE "mariadb" ADD COLUMN "logDriverSwarm" json;--> statement-breakpoint
ALTER TABLE "mongo" ADD COLUMN "logDriverSwarm" json;--> statement-breakpoint
ALTER TABLE "mysql" ADD COLUMN "logDriverSwarm" json;--> statement-breakpoint
ALTER TABLE "postgres" ADD COLUMN "logDriverSwarm" json;--> statement-breakpoint
ALTER TABLE "redis" ADD COLUMN "logDriverSwarm" json;