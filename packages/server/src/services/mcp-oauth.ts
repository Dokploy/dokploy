import { createHash } from "node:crypto";
import { db } from "@dokploy/server/db";
import {
	member,
	oauthAccessToken,
	oauthClient,
	oauthConsent,
	oauthRefreshToken,
	organization,
	user,
} from "@dokploy/server/db/schema";
import { APIError } from "better-auth/api";
import { and, desc, eq, gt, isNull, lt, notExists } from "drizzle-orm";
import { IS_CLOUD } from "../constants";
import { checkPermission } from "./permission";
import { getSignInBlockForOrg } from "./sign-in-requirement";
import { getWebServerSettings } from "./web-server-settings";

export const MCP_SCOPES = ["dokploy", "offline_access"] as const;
export const MCP_ACCESS_TOKEN_PREFIX = "dokploy_oat_";
const UNUSED_CLIENT_TTL_MS = 24 * 60 * 60 * 1000;

export const getCanonicalOrigin = async (): Promise<string | null> => {
	if (process.env.BETTER_AUTH_URL) return process.env.BETTER_AUTH_URL;
	const settings = await getWebServerSettings();
	if (settings?.host) {
		return `${settings.https ? "https" : "http"}://${settings.host}`;
	}
	return settings?.serverIp ? `http://${settings.serverIp}:3000` : null;
};

export const isSecureOrigin = (origin: string) => {
	const { protocol, hostname } = new URL(origin);
	return protocol === "https:" || ["localhost", "127.0.0.1"].includes(hostname);
};

export const isMcpEnabled = async () =>
	IS_CLOUD
		? process.env.DOKPLOY_MCP_ENABLED === "true"
		: !!(await getWebServerSettings())?.mcpEnabled;

export const getMcpUrl = (origin: string) =>
	`${new URL(origin).origin}/api/mcp`;

export type McpOAuthConfig = { resourceUrl: string; issuer: string };

// Null means the feature is off: the MCP and OAuth endpoints answer 404.
export const getMcpOAuthConfig = async (): Promise<McpOAuthConfig | null> => {
	if (!(await isMcpEnabled())) return null;
	const origin = await getCanonicalOrigin();
	if (!origin || !isSecureOrigin(origin)) return null;
	return {
		resourceUrl: getMcpUrl(origin),
		issuer: `${new URL(origin).origin}/api/auth`,
	};
};

// RFC 9728 puts the resource's path after the well-known segment.
export const getMcpResourceMetadataUrl = ({ resourceUrl }: McpOAuthConfig) => {
	const { origin, pathname } = new URL(resourceUrl);
	return `${origin}/.well-known/oauth-protected-resource${pathname}`;
};

export const getMcpResourceMetadata = async () => {
	const config = await getMcpOAuthConfig();
	return (
		config && {
			resource: config.resourceUrl,
			authorization_servers: [config.issuer],
			scopes_supported: ["dokploy"],
			bearer_methods_supported: ["header"],
			resource_name: "Dokploy",
		}
	);
};

const withoutTrailingSlash = (url: string) => url.replace(/\/+$/, "");

export const isMcpResource = (
	resource: unknown,
	{ resourceUrl }: McpOAuthConfig,
) =>
	typeof resource === "string" &&
	withoutTrailingSlash(resource) === withoutTrailingSlash(resourceUrl);

export const getMcpOAuthMetadata = async () => {
	const config = await getMcpOAuthConfig();
	if (!config) return null;
	const { issuer } = config;
	return {
		issuer,
		authorization_endpoint: `${issuer}/oauth2/authorize`,
		token_endpoint: `${issuer}/oauth2/token`,
		registration_endpoint: `${issuer}/oauth2/register`,
		revocation_endpoint: `${issuer}/oauth2/revoke`,
		scopes_supported: MCP_SCOPES,
		response_types_supported: ["code"],
		response_modes_supported: ["query"],
		grant_types_supported: ["authorization_code", "refresh_token"],
		token_endpoint_auth_methods_supported: [
			"none",
			"client_secret_basic",
			"client_secret_post",
		],
		code_challenge_methods_supported: ["S256"],
		authorization_response_iss_parameter_supported: true,
	};
};

export const hashOAuthToken = (token: string) =>
	createHash("sha256").update(token).digest("hex");

/** Returns the organization the client will be bound to, or throws. */
export const assertCanAuthorizeMcpClient = async (
	currentUser: { id: string } & Record<string, unknown>,
	session: Record<string, unknown>,
) => {
	const organizationId = session.activeOrganizationId;
	if (typeof organizationId !== "string" || !organizationId) {
		throw new APIError("BAD_REQUEST", { message: "Select an organization" });
	}
	if (session.impersonatedBy) {
		throw new APIError("FORBIDDEN", {
			message: "You can't connect apps while impersonating a user",
		});
	}
	const block = await getSignInBlockForOrg({
		organizationId,
		user: {
			id: currentUser.id,
			twoFactorEnabled: !!currentUser.twoFactorEnabled,
		},
		session,
		isApiKeyRequest: false,
	});
	if (block) throw new APIError("FORBIDDEN", { message: block });
	try {
		await checkPermission(
			{
				user: { id: currentUser.id },
				session: { activeOrganizationId: organizationId },
			},
			{ api: ["read"] },
		);
	} catch {
		throw new APIError("FORBIDDEN", {
			message: "You don't have API access in this organization",
		});
	}
	return organizationId;
};

export const resolveOAuthAccessToken = async (bearer: string) => {
	if (!(await getMcpOAuthConfig())) return null;
	const [row] = await db
		.select({
			clientId: oauthAccessToken.clientId,
			user,
			member,
			organization,
		})
		.from(oauthAccessToken)
		.innerJoin(oauthClient, eq(oauthClient.clientId, oauthAccessToken.clientId))
		.innerJoin(user, eq(user.id, oauthAccessToken.userId))
		.innerJoin(
			member,
			and(
				eq(member.userId, user.id),
				eq(member.organizationId, oauthAccessToken.referenceId),
			),
		)
		.innerJoin(organization, eq(organization.id, member.organizationId))
		// A code issued before disconnecting can still be exchanged afterwards.
		.innerJoin(
			oauthConsent,
			and(
				eq(oauthConsent.clientId, oauthAccessToken.clientId),
				eq(oauthConsent.userId, user.id),
				eq(oauthConsent.referenceId, member.organizationId),
			),
		)
		.where(
			and(
				eq(
					oauthAccessToken.token,
					hashOAuthToken(bearer.slice(MCP_ACCESS_TOKEN_PREFIX.length)),
				),
				gt(oauthAccessToken.expiresAt, new Date()),
				isNull(user.deactivatedAt),
			),
		)
		.limit(1);
	if (!row) return null;
	return {
		clientId: row.clientId,
		user: row.user,
		member: { ...row.member, organization: row.organization },
	};
};

export const findOAuthClientForConsent = async (clientId: string) => {
	const client = await db.query.oauthClient.findFirst({
		where: eq(oauthClient.clientId, clientId),
		columns: { name: true, uri: true },
	});
	return client ?? null;
};

export const listMcpConnections = async (userId: string) =>
	db
		.select({
			id: oauthConsent.id,
			clientName: oauthClient.name,
			organizationName: organization.name,
			createdAt: oauthConsent.createdAt,
		})
		.from(oauthConsent)
		.innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
		.innerJoin(organization, eq(organization.id, oauthConsent.referenceId))
		.where(eq(oauthConsent.userId, userId))
		.orderBy(desc(oauthConsent.createdAt));

export const revokeMcpConnection = async (userId: string, id: string) =>
	db.transaction(async (tx) => {
		const [consent] = await tx
			.delete(oauthConsent)
			.where(and(eq(oauthConsent.id, id), eq(oauthConsent.userId, userId)))
			.returning();
		if (!consent?.referenceId) return null;
		for (const table of [oauthAccessToken, oauthRefreshToken]) {
			await tx
				.delete(table)
				.where(
					and(
						eq(table.clientId, consent.clientId),
						eq(table.userId, userId),
						eq(table.referenceId, consent.referenceId),
					),
				);
		}
		return consent;
	});

// Anyone can register a client, so the ones nobody approved are dropped.
export const deleteUnusedOAuthClients = async () => {
	await db
		.delete(oauthAccessToken)
		.where(lt(oauthAccessToken.expiresAt, new Date()));
	await db
		.delete(oauthClient)
		.where(
			and(
				lt(oauthClient.createdAt, new Date(Date.now() - UNUSED_CLIENT_TTL_MS)),
				notExists(
					db
						.select({ id: oauthConsent.id })
						.from(oauthConsent)
						.where(eq(oauthConsent.clientId, oauthClient.clientId)),
				),
			),
		);
};
