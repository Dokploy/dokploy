CREATE TABLE "former_member" (
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"removed_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "former_member_organization_id_user_id_pk" PRIMARY KEY("organization_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "former_member" ADD CONSTRAINT "former_member_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE TEMP TABLE "guessed_owner" ON COMMIT DROP AS
SELECT * FROM (
	SELECT "projectId" AS "id", "projectId" AS "project_id", "organizationId" AS "organization_id", "assignedTo" AS "user_id", "createdAt" AS "created_at", 'project' AS "kind", false AS "is_default" FROM "project"
	UNION ALL
	SELECT e."environmentId", p."projectId", p."organizationId", e."assignedTo", e."createdAt", 'environment', e."isDefault" FROM "environment" e JOIN "project" p USING ("projectId")
	UNION ALL
	SELECT t."applicationId", p."projectId", p."organizationId", t."assignedTo", t."createdAt", 'service', false FROM "application" t JOIN "environment" e USING ("environmentId") JOIN "project" p USING ("projectId")
	UNION ALL
	SELECT t."composeId", p."projectId", p."organizationId", t."assignedTo", t."createdAt", 'service', false FROM "compose" t JOIN "environment" e USING ("environmentId") JOIN "project" p USING ("projectId")
	UNION ALL
	SELECT t."postgresId", p."projectId", p."organizationId", t."assignedTo", t."createdAt", 'service', false FROM "postgres" t JOIN "environment" e USING ("environmentId") JOIN "project" p USING ("projectId")
	UNION ALL
	SELECT t."mysqlId", p."projectId", p."organizationId", t."assignedTo", t."createdAt", 'service', false FROM "mysql" t JOIN "environment" e USING ("environmentId") JOIN "project" p USING ("projectId")
	UNION ALL
	SELECT t."mariadbId", p."projectId", p."organizationId", t."assignedTo", t."createdAt", 'service', false FROM "mariadb" t JOIN "environment" e USING ("environmentId") JOIN "project" p USING ("projectId")
	UNION ALL
	SELECT t."mongoId", p."projectId", p."organizationId", t."assignedTo", t."createdAt", 'service', false FROM "mongo" t JOIN "environment" e USING ("environmentId") JOIN "project" p USING ("projectId")
	UNION ALL
	SELECT t."redisId", p."projectId", p."organizationId", t."assignedTo", t."createdAt", 'service', false FROM "redis" t JOIN "environment" e USING ("environmentId") JOIN "project" p USING ("projectId")
	UNION ALL
	SELECT t."libsqlId", p."projectId", p."organizationId", t."assignedTo", t."createdAt", 'service', false FROM "libsql" t JOIN "environment" e USING ("environmentId") JOIN "project" p USING ("projectId")
) items
WHERE "user_id" IS NOT NULL AND "created_at" < (
	SELECT greatest('2026-12-09T16:44:59Z', max("createdAt")) FROM (
		SELECT "createdAt" FROM "project" WHERE "assignedTo" IS NULL
		UNION ALL
		SELECT "createdAt" FROM "environment" WHERE "assignedTo" IS NULL
	) before_owners
);--> statement-breakpoint
DELETE FROM "guessed_owner" g
USING "audit_log" a
WHERE a."action" = 'create'
	AND (
		(a."resource_id" = g."id" AND (
			(g."kind" = 'project' AND a."resource_type" = 'project')
			OR (g."kind" = 'environment' AND a."resource_type" = 'environment')
			OR (g."kind" = 'service' AND a."resource_type" IN ('service', 'compose'))
		))
		OR (g."is_default" AND a."resource_type" = 'project' AND a."resource_id" = g."project_id")
	)
	AND (a."user_id" IS NOT NULL OR NOT EXISTS (SELECT 1 FROM "user" u WHERE u."id" = g."user_id"));--> statement-breakpoint
DELETE FROM "guessed_owner" g
USING (
	SELECT "organization_id", "metadata"::jsonb AS "change"
	FROM "audit_log"
	WHERE "action" = 'update' AND "resource_type" = 'project' AND "metadata" LIKE '{"assignedTo":"%'
) r
WHERE r."organization_id" = g."organization_id" AND r."change"->>'assignedTo' = g."user_id"
	AND (
		r."change"->'projectIds' ? g."id"
		OR (
			NOT r."change"->'projectIds' ? g."project_id"
			AND (r."change"->'environmentIds' ? g."id" OR r."change"->'serviceIds' ? g."id")
		)
	);--> statement-breakpoint
DELETE FROM "guessed_owner" g
USING "member" m
WHERE m."organization_id" = g."organization_id" AND m."user_id" = g."user_id"
	AND m."role" IN ('owner', 'admin')
	AND g."id" <> ALL(m."accesedProjects" || m."accessedEnvironments" || m."accesedServices")
	AND NOT (g."is_default" AND g."project_id" = ANY(m."accesedProjects"));--> statement-breakpoint
UPDATE "project" t SET "assignedTo" = NULL FROM "guessed_owner" g WHERE t."projectId" = g."id";--> statement-breakpoint
UPDATE "environment" t SET "assignedTo" = NULL FROM "guessed_owner" g WHERE t."environmentId" = g."id";--> statement-breakpoint
UPDATE "application" t SET "assignedTo" = NULL FROM "guessed_owner" g WHERE t."applicationId" = g."id";--> statement-breakpoint
UPDATE "compose" t SET "assignedTo" = NULL FROM "guessed_owner" g WHERE t."composeId" = g."id";--> statement-breakpoint
UPDATE "postgres" t SET "assignedTo" = NULL FROM "guessed_owner" g WHERE t."postgresId" = g."id";--> statement-breakpoint
UPDATE "mysql" t SET "assignedTo" = NULL FROM "guessed_owner" g WHERE t."mysqlId" = g."id";--> statement-breakpoint
UPDATE "mariadb" t SET "assignedTo" = NULL FROM "guessed_owner" g WHERE t."mariadbId" = g."id";--> statement-breakpoint
UPDATE "mongo" t SET "assignedTo" = NULL FROM "guessed_owner" g WHERE t."mongoId" = g."id";--> statement-breakpoint
UPDATE "redis" t SET "assignedTo" = NULL FROM "guessed_owner" g WHERE t."redisId" = g."id";--> statement-breakpoint
UPDATE "libsql" t SET "assignedTo" = NULL FROM "guessed_owner" g WHERE t."libsqlId" = g."id";
