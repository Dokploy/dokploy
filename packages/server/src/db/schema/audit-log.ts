import { relations } from "drizzle-orm";
import { index, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { nanoid } from "nanoid";
import type { AuditChange } from "../../services/proprietary/audit-changes";
import { organization } from "./account";
import { user } from "./user";

export const auditLog = pgTable(
	"audit_log",
	{
		id: text("id")
			.primaryKey()
			.$defaultFn(() => nanoid()),
		organizationId: text("organization_id").references(() => organization.id, {
			onDelete: "set null",
		}),
		userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
		userEmail: text("user_email").notNull(),
		userRole: text("user_role").notNull(),
		action: text("action").notNull(),
		resourceType: text("resource_type").notNull(),
		resourceId: text("resource_id"),
		resourceName: text("resource_name"),
		metadata: text("metadata"),
		status: text("status").$type<AuditStatus>().notNull().default("success"),
		operation: text("operation"),
		ip: text("ip"),
		userAgent: text("user_agent"),
		authMethod: text("auth_method"),
		authClientId: text("auth_client_id"),
		authClientName: text("auth_client_name"),
		impersonatedBy: text("impersonated_by"),
		changes: jsonb("changes").$type<AuditChange[]>(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(t) => ({
		orgCreatedAtIdx: index("auditLog_organizationId_createdAt_idx").on(
			t.organizationId,
			t.createdAt,
		),
		userIdx: index("auditLog_userId_idx").on(t.userId),
		createdAtIdx: index("auditLog_createdAt_idx").on(t.createdAt),
	}),
);

export const auditLogRelations = relations(auditLog, ({ one }) => ({
	organization: one(organization, {
		fields: [auditLog.organizationId],
		references: [organization.id],
	}),
	user: one(user, {
		fields: [auditLog.userId],
		references: [user.id],
	}),
}));

export type AuditLog = typeof auditLog.$inferSelect;
export type NewAuditLog = typeof auditLog.$inferInsert;

export const AUDIT_STATUSES = ["success", "failed", "denied"] as const;

export type AuditStatus = (typeof AUDIT_STATUSES)[number];

export const AUDIT_ACTIONS = [
	"create",
	"update",
	"delete",
	"deploy",
	"cancel",
	"redeploy",
	"login",
	"logout",
	"restore",
	"download",
	"run",
	"start",
	"stop",
	"reload",
	"rebuild",
	"move",
	"export",
	"import",
	"open",
	"enable",
	"disable",
	"reset",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const AUDIT_RESOURCE_TYPES = [
	"project",
	"service",
	"environment",
	"deployment",
	"user",
	"customRole",
	"domain",
	"certificate",
	"registry",
	"server",
	"sshKey",
	"gitProvider",
	"destination",
	"notification",
	"settings",
	"session",
	"port",
	"redirect",
	"security",
	"schedule",
	"backup",
	"volumeBackup",
	"docker",
	"swarm",
	"previewDeployment",
	"organization",
	"invitation",
	"cluster",
	"mount",
	"application",
	"compose",
	"network",
	"vaultProvider",
	"kubernetes",
	"kubernetesCluster",
	"dnsProvider",
	"sandbox",
	"telemetryProvider",
	"ai",
	"resourceLimitProfile",
	"apiKey",
	"sso",
	"scim",
	"licenseKey",
	"whitelabeling",
	"cloudServer",
	"billing",
	"tag",
	"terminal",
	"auditLog",
	"password",
	"twoFactor",
	"passkey",
] as const;

export type AuditResourceType = (typeof AUDIT_RESOURCE_TYPES)[number];
