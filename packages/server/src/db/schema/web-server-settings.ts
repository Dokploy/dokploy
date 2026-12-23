import { relations, sql } from "drizzle-orm";
import {
	boolean,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { nanoid } from "nanoid";
import { z } from "zod";
import { organization } from "./account";
import { dnsProvider } from "./dns-provider";
import type { DomainDnsState } from "./domain";
import {
	type AgentConfig,
	agentConfigSchema,
	certificateType,
	defaultAgentConfig,
} from "./shared";
import { user } from "./user";

export const webServerSettings = pgTable("webServerSettings", {
	id: text("id")
		.notNull()
		.primaryKey()
		.$defaultFn(() => nanoid()),
	// Web Server Configuration
	serverIp: text("serverIp"),
	certificateType: certificateType("certificateType").notNull().default("none"),
	https: boolean("https").notNull().default(false),
	host: text("host"),
	dnsProviderId: text("dnsProviderId").references(
		() => dnsProvider.dnsProviderId,
		{ onDelete: "set null" },
	),
	dns: jsonb("dns").$type<DomainDnsState>(),
	letsEncryptEmail: text("letsEncryptEmail"),
	sshPrivateKey: text("sshPrivateKey"),
	enableDockerCleanup: boolean("enableDockerCleanup").notNull().default(true),
	logCleanupCron: text("logCleanupCron").default("0 0 * * *"),
	telemetryProviderIds: text("telemetryProviderIds")
		.array()
		.notNull()
		.default(sql`ARRAY[]::text[]`),
	vectorAgentOrganizationId: text("vectorAgentOrganizationId").references(
		() => organization.id,
		{ onDelete: "set null" },
	),
	agentConfig: jsonb("agentConfig")
		.$type<AgentConfig>()
		.notNull()
		.default(defaultAgentConfig),
	// Whitelabeling Configuration (Enterprise / Proprietary)
	whitelabelingConfig: jsonb("whitelabelingConfig")
		.$type<{
			appName: string | null;
			appDescription: string | null;
			logoUrl: string | null;
			faviconUrl: string | null;
			customCss: string | null;
			loginLogoUrl: string | null;
			supportUrl: string | null;
			docsUrl: string | null;
			errorPageTitle: string | null;
			errorPageDescription: string | null;
			footerText: string | null;
			ogImageUrl: string | null;
			passwordResetGuide: string | null;
			supportEmail: string | null;
			logoLightUrl: string | null;
			loginLogoLightUrl: string | null;
			faviconLightUrl: string | null;
			dualModeBranding: boolean;
		}>()
		.default({
			appName: null,
			appDescription: null,
			logoUrl: null,
			faviconUrl: null,
			customCss: null,
			loginLogoUrl: null,
			supportUrl: null,
			docsUrl: null,
			errorPageTitle: null,
			errorPageDescription: null,
			footerText: null,
			ogImageUrl: null,
			passwordResetGuide: null,
			supportEmail: null,
			logoLightUrl: null,
			loginLogoLightUrl: null,
			faviconLightUrl: null,
			dualModeBranding: false,
		}),
	// Deployment Configuration (self-hosted only)
	remoteServersOnly: boolean("remoteServersOnly").notNull().default(false),
	s3EnvAuthOrganizationId: text("s3EnvAuthOrganizationId").references(
		() => organization.id,
		{ onDelete: "set null" },
	),
	// Concurrent builds on the local web server
	buildsConcurrency: integer("buildsConcurrency").notNull().default(1),
	// Auth Configuration (self-hosted only)
	enforceSSO: boolean("enforceSSO").notNull().default(false),
	instanceOwnerId: text("instanceOwnerId").references(() => user.id, {
		onDelete: "set null",
	}),
	pendingOwnerId: text("pendingOwnerId").references(() => user.id, {
		onDelete: "set null",
	}),
	pendingOwnerExpiresAt: timestamp("pendingOwnerExpiresAt"),
	// Cache Cleanup Configuration
	cleanupCacheApplications: boolean("cleanupCacheApplications")
		.notNull()
		.default(false),
	cleanupCacheOnPreviews: boolean("cleanupCacheOnPreviews")
		.notNull()
		.default(false),
	cleanupCacheOnCompose: boolean("cleanupCacheOnCompose")
		.notNull()
		.default(false),
	createdAt: timestamp("created_at").defaultNow(),
	updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const webServerSettingsRelations = relations(
	webServerSettings,
	() => ({}),
);

const createSchema = createInsertSchema(webServerSettings, {
	id: z.string().min(1),
});

export const apiUpdateWebServerSettings = createSchema
	.partial()
	.extend({
		serverIp: z.string().optional(),
		certificateType: z.enum(["letsencrypt", "none", "custom"]).optional(),
		https: z.boolean().optional(),
		host: z.string().optional(),
		letsEncryptEmail: z.string().email().optional().nullable(),
		sshPrivateKey: z.string().optional(),
		enableDockerCleanup: z.boolean().optional(),
		logCleanupCron: z.string().optional().nullable(),
		agentConfig: agentConfigSchema.optional(),
		cleanupCacheApplications: z.boolean().optional(),
		cleanupCacheOnPreviews: z.boolean().optional(),
		cleanupCacheOnCompose: z.boolean().optional(),
		remoteServersOnly: z.boolean().optional(),
		enforceSSO: z.boolean().optional(),
		buildsConcurrency: z.number().int().min(1).max(100).optional(),
	})
	.omit({
		telemetryProviderIds: true,
		vectorAgentOrganizationId: true,
		s3EnvAuthOrganizationId: true,
		instanceOwnerId: true,
		pendingOwnerId: true,
		pendingOwnerExpiresAt: true,
	});

export const apiUpdateWebServerBuildsConcurrency = z.object({
	buildsConcurrency: z.number().int().min(1).max(100),
});

export const apiAssignDomain = z
	.object({
		host: z.string(),
		certificateType: z.enum(["letsencrypt", "none", "custom"]),
		letsEncryptEmail: z
			.union([z.string().email(), z.literal("")])
			.optional()
			.nullable(),
		https: z.boolean().optional(),
		dnsProviderId: z.string().min(1).nullable().optional(),
		dnsProxied: z.boolean().optional(),
		releaseDnsRecord: z.boolean().optional(),
	})
	.required()
	.partial({
		dnsProviderId: true,
		dnsProxied: true,
		releaseDnsRecord: true,
		letsEncryptEmail: true,
		https: true,
	});

export const apiSaveSSHKey = z
	.object({
		sshPrivateKey: z.string(),
	})
	.required();

export const apiUpdateDockerCleanup = z.object({
	enableDockerCleanup: z.boolean(),
	serverId: z.string().optional(),
});

// Whitelabeling validation schemas
const safeUrl = z
	.string()
	.refine((url) => /^https?:\/\//i.test(url), {
		message: "Only http:// and https:// URLs are allowed",
	})
	.nullable();

export const whitelabelingConfigSchema = z.object({
	appName: z.string().nullable(),
	appDescription: z.string().nullable(),
	logoUrl: safeUrl,
	faviconUrl: safeUrl,
	customCss: z.string().nullable(),
	loginLogoUrl: safeUrl,
	supportUrl: safeUrl,
	docsUrl: safeUrl,
	errorPageTitle: z.string().nullable(),
	errorPageDescription: z.string().nullable(),
	footerText: z.string().nullable(),
	ogImageUrl: safeUrl,
	passwordResetGuide: z.string().nullable(),
	supportEmail: z.string().email().nullable(),
	logoLightUrl: safeUrl,
	loginLogoLightUrl: safeUrl,
	faviconLightUrl: safeUrl,
	dualModeBranding: z.boolean(),
});

export const apiUpdateWebServerMonitoring = z
	.object({
		agentConfig: agentConfigSchema.optional(),
	})
	.optional();

export const apiUpdateWhitelabeling = z.object({
	whitelabelingConfig: whitelabelingConfigSchema,
});
