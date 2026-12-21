import type { IncomingMessage } from "node:http";
import { apiKey } from "@better-auth/api-key";
import { oauthProvider } from "@better-auth/oauth-provider";
import { passkey } from "@better-auth/passkey";
import { scim } from "@better-auth/scim";
import { sso } from "@better-auth/sso";
import * as bcrypt from "bcrypt";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import {
	APIError,
	createAuthMiddleware,
	getSessionFromCtx,
	isAPIError,
} from "better-auth/api";
import { admin, organization, twoFactor } from "better-auth/plugins";
import { and, desc, eq } from "drizzle-orm";
import {
	ACCOUNT_DEACTIVATED_MESSAGE,
	getRootAdminIds,
	IS_CLOUD,
} from "../constants";
import { db } from "../db";
import * as schema from "../db/schema";
import {
	getTrustedOrigins,
	getTrustedProviders,
	getUserByToken,
} from "../services/admin";
import {
	type RestrictedApiKey,
	restrictApiKey,
} from "../services/api-key-access";
import { transferGitProvidersToOrganizationOwner } from "../services/git-provider";
import {
	assertCanAuthorizeMcpClient,
	deleteUnusedOAuthClients,
	getCanonicalOrigin,
	getMcpOAuthConfig,
	hashOAuthToken,
	isMcpResource,
	MCP_ACCESS_TOKEN_PREFIX,
	MCP_SCOPES,
	resolveOAuthAccessToken,
} from "../services/mcp-oauth";
import {
	getOrganizationMembershipLimit,
	hasRoomForNewMember,
	joinOrganizationWithinLimit,
	ORGANIZATION_MEMBERSHIP_LIMIT_REACHED_MESSAGE,
} from "../services/organization";
import {
	type AuditAction,
	type AuditResourceType,
	auditAccountEvent,
	createAuditLog,
} from "../services/proprietary/audit-log";
import { resolveOrganizationDefaultRole } from "../services/proprietary/license-key";
import {
	isSensitiveActionAllowed,
	SENSITIVE_VERIFICATION_REQUIRED,
} from "../services/sensitive-action";
import {
	canChangeSignInFactors,
	computeSignInBlock,
	getSignInBlockForOrg,
	getUserOrganizationsRequiring,
	resolveAuthMethod,
	type SignInBlock,
} from "../services/sign-in-requirement";
import {
	getWebServerSettings,
	updateWebServerSettings,
} from "../services/web-server-settings";
import {
	DISPOSABLE_EMAIL_MESSAGE,
	isDisposableEmail,
} from "../utils/disposable-email";
import {
	isWeakNewPassword,
	STRONG_PASSWORD_MESSAGE,
} from "../utils/password-validation";
import { getHubSpotUTK, submitToHubSpot } from "../utils/tracking/hubspot";
import { captureEvent, getPostHogSessionId } from "../utils/tracking/posthog";
import {
	sendResetPasswordEmail,
	sendVerificationEmail,
} from "../verification/send-verification-email";
import { getPublicIpWithFallback } from "../wss/utils";
import { ac, adminRole, memberRole, ownerRole } from "./access-control";
import { getApiKeyOrganizationId } from "./api-key-metadata";
import {
	emitAuditEvent,
	isAuditStreamEnabled,
	redactAuditValue,
	requestNetworkFields,
} from "./audit-stream";
import { betterAuthSecret } from "./auth-secret";

const resolveTrustedOrigins = async () => {
	try {
		if (IS_CLOUD) {
			return await getTrustedOrigins();
		}
		const [trustedOrigins, settings] = await Promise.all([
			getTrustedOrigins(),
			getWebServerSettings(),
		]);

		if (!settings) return [];

		const devOrigins =
			process.env.NODE_ENV === "development"
				? ["http://localhost:3000", "https://dev.dokploy.cloud"]
				: [];
		return [
			...(settings?.serverIp ? [`http://${settings?.serverIp}:3000`] : []),
			...(settings?.host ? [`https://${settings?.host}`] : []),
			...devOrigins,
			...trustedOrigins,
		];
	} catch (error) {
		console.error("Failed to resolve trusted origins:", error);
		return [];
	}
};

const rewriteToCanonicalOrigin = async (url: string): Promise<string> => {
	try {
		const origin = await getCanonicalOrigin();
		if (!origin) return url;
		const target = new URL(url);
		const canonical = new URL(origin);
		target.protocol = canonical.protocol;
		target.host = canonical.host;
		return target.toString();
	} catch {
		return url;
	}
};

const recordSessionActivity = async (session: {
	userId: string;
	impersonatedBy?: string | null;
}) => {
	if (session.impersonatedBy) return;
	try {
		await db
			.update(schema.user)
			.set({ lastSessionAt: new Date() })
			.where(eq(schema.user.id, session.userId));
	} catch (error) {
		console.error("Failed to record session activity:", error);
	}
};

const SENSITIVE_AUTH_PATHS = [
	"/organization/remove-member",
	"/organization/cancel-invitation",
	"/organization/leave",
	"/organization/create-role",
	"/organization/update-role",
	"/organization/delete-role",
	"/api-key/delete",
	"/sso/update-provider",
	"/sso/delete-provider",
	"/passkey/generate-register-options",
	"/passkey/verify-registration",
	"/passkey/delete-passkey",
	"/link-social",
	"/unlink-account",
	"/two-factor/enable",
	"/two-factor/disable",
	"/two-factor/get-totp-uri",
	"/two-factor/generate-backup-codes",
	"/change-password",
	"/admin/impersonate-user",
];

const ALLOWED_ADMIN_PATHS = IS_CLOUD
	? ["/admin/impersonate-user", "/admin/stop-impersonating"]
	: [];

const SENSITIVE_AUTH_GET_PATHS = [
	"/callback/",
	"/oauth2/callback",
	"/sso/callback",
	"/verify-email",
	"/admin/",
	"/api-key/",
	"/list-sessions",
	"/two-factor/",
];

type AuthHookContext = Parameters<typeof getSessionFromCtx>[0];

const MCP_OAUTH_PATHS = [
	"/oauth2/register",
	"/oauth2/authorize",
	"/oauth2/consent",
	"/oauth2/token",
	"/oauth2/revoke",
];

const prepareMcpOAuthRequest = async (ctx: AuthHookContext) => {
	if (!MCP_OAUTH_PATHS.includes(ctx.path)) return;
	const config = await getMcpOAuthConfig();
	if (!config) throw new APIError("NOT_FOUND");

	// better-auth keeps the host of the first request it ever served, which on
	// self-hosted may be the bare IP; clients compare this with the issuer.
	ctx.context.baseURL = config.issuer;

	const requested = ctx.path === "/oauth2/token" ? ctx.body : ctx.query;
	const resources = [requested?.resource ?? []].flat();
	if (!resources.every((resource) => isMcpResource(resource, config))) {
		throw new APIError("BAD_REQUEST", {
			error: "invalid_target",
			error_description: "Unknown resource",
		});
	}

	if (ctx.path === "/oauth2/token") {
		// The plugin only knows a static audience list, so it must not see this.
		delete ctx.body?.resource;
	}

	if (ctx.path === "/oauth2/register" && ctx.body) {
		ctx.body.scope = MCP_SCOPES.join(" ");
		await deleteUnusedOAuthClients();
	}

	// Consent re-enters authorize internally; only the browser request must be sent to the consent page.
	const isBrowserAuthorize =
		ctx.path === "/oauth2/authorize" &&
		new URL(ctx.request?.url ?? config.issuer).pathname.endsWith(
			"/oauth2/authorize",
		);
	if (isBrowserAuthorize) {
		ctx.query.scope = MCP_SCOPES.join(" ");
		// Always ask, so the user can pick the organization each time.
		if (ctx.query.prompt !== "none") ctx.query.prompt = "consent";
	}
};

// better-auth endpoints that read or change an organization without going through tRPC.
const SIGN_IN_GATED_AUTH_PATHS = [
	"/organization/remove-member",
	"/organization/cancel-invitation",
	"/organization/create-role",
	"/organization/update-role",
	"/organization/delete-role",
	"/organization/list-members",
	"/organization/list-roles",
	"/organization/get-role",
	"/sso/register",
	"/sso/update-provider",
	"/sso/delete-provider",
	"/sso/get-provider",
	"/sso/request-domain-verification",
	"/sso/verify-domain",
];

// Changing second factors from a password-only session would let someone with just the password satisfy a passkey requirement.
const SIGN_IN_FACTOR_PATHS = [
	"/passkey/generate-register-options",
	"/passkey/verify-registration",
	"/passkey/delete-passkey",
	"/two-factor/enable",
];

type HookSession = NonNullable<Awaited<ReturnType<typeof getSessionFromCtx>>>;

const resolveAuthPathOrganizationIds = async (
	ctx: AuthHookContext,
	current: HookSession,
): Promise<string[]> => {
	const body = (ctx.body ?? {}) as Record<string, unknown>;
	const query = (ctx.query ?? {}) as Record<string, unknown>;
	const active = current.session.activeOrganizationId ?? undefined;

	if (ctx.path === "/organization/cancel-invitation") {
		const invitationId = body.invitationId;
		if (typeof invitationId !== "string") return [];
		const row = await db.query.invitation.findFirst({
			where: eq(schema.invitation.id, invitationId),
			columns: { organizationId: true },
		});
		return row ? [row.organizationId] : [];
	}

	if (ctx.path === "/sso/providers") {
		return active ? [active] : [];
	}

	if (ctx.path.startsWith("/sso/") && ctx.path !== "/sso/register") {
		const providerId = body.providerId ?? query.providerId;
		if (typeof providerId !== "string") return [];
		const provider = await db.query.ssoProvider.findFirst({
			where: eq(schema.ssoProvider.providerId, providerId),
			columns: { organizationId: true },
		});
		return provider?.organizationId ? [provider.organizationId] : [];
	}

	const target = body.organizationId ?? query.organizationId ?? active;
	return typeof target === "string" && target ? [target] : [];
};

const enforceSignInRequirementOnAuthPath = async (ctx: AuthHookContext) => {
	const isGated =
		SIGN_IN_GATED_AUTH_PATHS.includes(ctx.path) ||
		ctx.path === "/sso/providers";
	const isUnlinkPassword =
		ctx.path === "/unlink-account" &&
		(ctx.body as { providerId?: string } | undefined)?.providerId ===
			"credential";
	const isFactorChange = SIGN_IN_FACTOR_PATHS.includes(ctx.path);
	if (!isGated && !isUnlinkPassword && !isFactorChange) return;

	const current = await getSessionFromCtx(ctx);
	if (!current) return;
	const sessionInfo = current.session as typeof current.session & {
		authMethod?: string | null;
		authProviderId?: string | null;
	};

	if (isGated) {
		const organizationIds = await resolveAuthPathOrganizationIds(ctx, current);
		for (const organizationId of organizationIds) {
			const block = await getSignInBlockForOrg({
				organizationId,
				user: current.user,
				session: sessionInfo,
				isApiKeyRequest: false,
			});
			if (block) throw new APIError("FORBIDDEN", { message: block });
		}
		return;
	}

	if (isUnlinkPassword) {
		if (current.user.twoFactorEnabled) return;
		const orgs = await getUserOrganizationsRequiring(
			current.user.id,
			"two_factor",
		);
		if (orgs.length > 0) {
			throw new APIError("FORBIDDEN", {
				message: `You can't remove your password while ${orgs[0]?.name} requires two-factor authentication. Enable two-factor authentication first.`,
			});
		}
		return;
	}

	if (
		!current.session.impersonatedBy &&
		!(await canChangeSignInFactors({
			user: current.user,
			session: sessionInfo,
		}))
	) {
		throw new APIError("FORBIDDEN", {
			message:
				"An organization you belong to requires passkey sign-in. Sign in again with your passkey, or with your password and authenticator code, to change your passkeys or two-factor authentication.",
		});
	}
};

// Only HTTP calls: server-side auth.api calls (getSession, verifyApiKey) have no request.
const auditAuthRequest = async (ctx: AuthHookContext, outcome: unknown) => {
	const method = ctx.request?.method;
	if (!isAuditStreamEnabled() || !method) return;
	if (
		method === "GET" &&
		!SENSITIVE_AUTH_GET_PATHS.some((path) => ctx.path.startsWith(path))
	) {
		return;
	}
	const error = isAPIError(outcome) ? outcome : undefined;
	// OAuth/SSO callbacks redirect on both outcomes; a failure carries ?error= in the Location.
	const location = error?.headers
		? new Headers(error.headers).get("location")
		: null;
	const redirectError = location
		? new URL(location, "http://localhost").searchParams.get("error")
		: null;
	const ok = (!error || error.statusCode < 400) && !redirectError;
	// Before hooks run ahead of sessionMiddleware, so a rejection there has no session yet.
	const actor =
		ctx.context.newSession ??
		ctx.context.session ??
		(error ? await getSessionFromCtx(ctx).catch(() => null) : null);
	emitAuditEvent({
		source: "auth",
		path: ctx.path,
		type: method,
		ok,
		errorCode: ok
			? undefined
			: (redirectError ?? String(error?.statusCode ?? "")),
		userId: actor?.user.id ?? null,
		userEmail: actor?.user.email ?? null,
		userRole: actor?.user.role ?? null,
		organizationId: actor?.session.activeOrganizationId ?? null,
		sessionId: actor?.session.id ?? null,
		impersonatedBy: actor?.session.impersonatedBy ?? null,
		authMethod: actor ? "session" : "anonymous",
		input: redactAuditValue({ body: ctx.body, query: ctx.query }),
		...requestNetworkFields(ctx.request?.headers),
	});
};

// A before-hook rejection skips the after hook, so it is audited on the way out.
const auditSignInFailure = async (ctx: AuthHookContext, outcome: unknown) => {
	if (
		ctx.path !== "/sign-in/email" ||
		!ctx.request ||
		!isAPIError(outcome) ||
		typeof ctx.body?.email !== "string"
	) {
		return;
	}
	await auditAccountEvent(
		{ email: ctx.body.email },
		{
			action: "login",
			resourceType: "session",
			status: "failed",
			metadata: { reason: outcome.message },
			request: requestNetworkFields(ctx.request.headers),
		},
	);
};

const ACCOUNT_SECURITY_EVENTS: Record<
	string,
	{
		action: AuditAction;
		resourceType: AuditResourceType;
		metadata?: Record<string, unknown>;
	}
> = {
	"/two-factor/verify-totp": { action: "enable", resourceType: "twoFactor" },
	"/two-factor/disable": { action: "disable", resourceType: "twoFactor" },
	"/two-factor/generate-backup-codes": {
		action: "update",
		resourceType: "twoFactor",
		metadata: { type: "regenerateBackupCodes" },
	},
	"/passkey/verify-registration": {
		action: "create",
		resourceType: "passkey",
	},
	"/passkey/delete-passkey": { action: "delete", resourceType: "passkey" },
	"/change-password": { action: "update", resourceType: "password" },
};

const auditAccountSecurityChange = async (
	ctx: AuthHookContext,
	outcome: unknown,
) => {
	const event = ACCOUNT_SECURITY_EVENTS[ctx.path];
	const current = ctx.context.session;
	if (!event || !current || !ctx.request || isAPIError(outcome)) return;
	// The same endpoint also checks codes of accounts that already have 2FA.
	if (event.action === "enable" && current.user.twoFactorEnabled) return;

	const passkey =
		event.resourceType === "passkey"
			? (outcome as { id?: string; name?: string } | undefined)
			: undefined;
	await auditAccountEvent(
		{ userId: current.user.id },
		{
			...event,
			resourceId: passkey ? (passkey.id ?? ctx.body?.id) : current.user.id,
			resourceName: passkey ? passkey.name : current.user.email,
			operation: ctx.path,
			request: {
				...requestNetworkFields(ctx.request.headers),
				authMethod: "session",
				impersonatedBy: current.session.impersonatedBy,
			},
		},
	);
};

const auditRejections =
	(hook: (ctx: AuthHookContext) => Promise<void>) =>
	async (ctx: AuthHookContext) => {
		try {
			await hook(ctx);
		} catch (error) {
			if (isAPIError(error)) {
				await auditAuthRequest(ctx, error);
				await auditSignInFailure(ctx, error);
			}
			throw error;
		}
	};

const organizationFullError = () =>
	new APIError("FORBIDDEN", {
		message: ORGANIZATION_MEMBERSHIP_LIMIT_REACHED_MESSAGE,
		code: "ORGANIZATION_MEMBER_LIMIT_REACHED",
	});

const assertOrganizationHasRoom = async (
	organizationId: string | null | undefined,
) => {
	if (organizationId && !(await hasRoomForNewMember(organizationId))) {
		throw organizationFullError();
	}
};

const findSsoProviderOrganizationId = async (
	providerId: string | undefined,
) => {
	if (!providerId) return undefined;
	const provider = await db.query.ssoProvider.findFirst({
		where: eq(schema.ssoProvider.providerId, providerId),
		columns: { organizationId: true },
	});
	return provider?.organizationId ?? undefined;
};

const createBetterAuth = () =>
	betterAuth({
		database: drizzleAdapter(db, {
			provider: "pg",
			schema: schema,
		}),
		disabledPaths: [
			"/sso/register",
			"/organization/create",
			"/organization/update",
			"/organization/delete",
			"/organization/update-member-role",
			"/organization/invite-member",
			// Only check membership and return invitation ids, which are sign-up tokens.
			"/organization/list-invitations",
			"/organization/get-full-organization",
			"/api-key/create",
			"/api-key/update",
			"/scim/generate-token",
			"/scim/list-provider-connections",
			"/scim/get-provider-connection",
			"/scim/delete-provider-connection",
			"/admin/oauth2/create-client",
			"/admin/oauth2/update-client",
			"/oauth2/create-client",
			"/oauth2/get-client",
			"/oauth2/public-client",
			"/oauth2/public-client-prelogin",
			"/oauth2/get-clients",
			"/oauth2/update-client",
			"/oauth2/client/rotate-secret",
			"/oauth2/delete-client",
			"/oauth2/get-consent",
			"/oauth2/get-consents",
			"/oauth2/update-consent",
			"/oauth2/delete-consent",
			"/oauth2/continue",
			"/oauth2/introspect",
			"/oauth2/userinfo",
			"/oauth2/end-session",
			...(!IS_CLOUD
				? [
						"/verify-email",
						"/organization/update-member-role",
						"/organization/invite-member",
					]
				: []),
		],
		secret: betterAuthSecret,
		onAPIError: {
			errorURL: "/",
		},
		...(!IS_CLOUD
			? {
					advanced: {
						useSecureCookies: false,
						defaultCookieAttributes: {
							sameSite: "lax",
							secure: false,
							httpOnly: true,
							path: "/",
						},
					},
				}
			: {
					advanced: {
						ipAddress: {
							// Traefik rewrites X-Forwarded-For to the Swarm ingress IP; Cloudflare's header survives.
							ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"],
						},
					},
				}),

		account: {
			accountLinking: {
				enabled: true,
				async trustedProviders() {
					const fromDb = await getTrustedProviders();
					return ["github", "google", ...fromDb];
				},
				allowDifferentEmails: true,
			},
		},
		appName: "Dokploy",
		socialProviders: {
			github: {
				clientId: process.env.GITHUB_CLIENT_ID as string,
				clientSecret: process.env.GITHUB_CLIENT_SECRET as string,
			},
			google: {
				clientId: process.env.GOOGLE_CLIENT_ID as string,
				clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
			},
		},
		logger: {
			disabled: process.env.NODE_ENV === "production",
		},
		trustedOrigins: resolveTrustedOrigins,
		hooks: {
			before: createAuthMiddleware(
				auditRejections(async (ctx) => {
					if (
						ctx.path.startsWith("/admin/") &&
						!ALLOWED_ADMIN_PATHS.includes(ctx.path)
					) {
						throw new APIError("FORBIDDEN");
					}

					ctx.context.trustedOrigins = [
						...(ctx.context.baseURL
							? [new URL(ctx.context.baseURL).origin]
							: []),
						...(await resolveTrustedOrigins()),
					].filter(Boolean);

					await enforceSignInRequirementOnAuthPath(ctx);
					await prepareMcpOAuthRequest(ctx);

					const isGrantingMcpAccess =
						ctx.path === "/oauth2/consent" && ctx.body?.accept === true;
					if (SENSITIVE_AUTH_PATHS.includes(ctx.path) || isGrantingMcpAccess) {
						const current = await getSessionFromCtx(ctx);
						// Calls without a cookie come from server-side auth.api.* usage, already guarded by tRPC.
						if (
							current &&
							!(await isSensitiveActionAllowed({
								sessionId: current.session.id,
								// better-auth authenticates these routes by cookie only, so an x-api-key header must not exempt them.
								isApiKeyRequest: false,
							}))
						) {
							throw new APIError("FORBIDDEN", {
								message: SENSITIVE_VERIFICATION_REQUIRED,
							});
						}
					}

					if (ctx.path === "/admin/impersonate-user") {
						const targetUserId = (ctx.body as { userId?: string } | undefined)
							?.userId;
						const target = targetUserId
							? await db.query.user.findFirst({
									where: eq(schema.user.id, targetUserId),
									columns: { allowImpersonation: true },
								})
							: undefined;
						if (!target?.allowImpersonation) {
							throw new APIError("FORBIDDEN", {
								message: "This user has not allowed impersonation",
							});
						}
					}

					if (ctx.path === "/two-factor/enable") {
						const session = await getSessionFromCtx(ctx);
						if (session && !session.user.twoFactorEnabled) {
							await db
								.update(schema.twoFactor)
								.set({ verified: false })
								.where(
									and(
										eq(schema.twoFactor.userId, session.user.id),
										eq(schema.twoFactor.verified, true),
									),
								);
						}
					}

					const isBlockedAuthPath =
						ctx.path.startsWith("/sign-in/email") ||
						ctx.path.startsWith("/sign-in/social") ||
						ctx.path.startsWith("/sign-in/passkey") ||
						ctx.path.startsWith("/sign-up/email") ||
						ctx.path.startsWith("/passkey/verify-authentication") ||
						ctx.path.startsWith("/passkey/generate-authenticate-options");

					if (!IS_CLOUD && isBlockedAuthPath) {
						const settings = await getWebServerSettings();
						if (settings?.enforceSSO) {
							throw new APIError("FORBIDDEN", {
								message:
									"SSO is enforced. Direct password, social, and passkey sign-in are disabled.",
							});
						}
					}

					if (isWeakNewPassword(ctx.path, ctx.body)) {
						throw new APIError("BAD_REQUEST", {
							message: STRONG_PASSWORD_MESSAGE,
						});
					}
				}),
			),
			after: createAuthMiddleware(async (ctx) => {
				await auditAuthRequest(ctx, ctx.context.returned);
				await auditSignInFailure(ctx, ctx.context.returned);
				await auditAccountSecurityChange(ctx, ctx.context.returned);
			}),
		},
		emailVerification: {
			sendOnSignUp: true,
			autoSignInAfterVerification: true,
			sendOnSignIn: true,
			sendVerificationEmail: async ({ user, url }) => {
				if (IS_CLOUD) {
					await sendVerificationEmail({
						userName: user.name || "User",
						email: user.email,
						verificationUrl: await rewriteToCanonicalOrigin(url),
					});
				}
			},
		},
		emailAndPassword: {
			enabled: true,
			autoSignIn: !IS_CLOUD,
			requireEmailVerification:
				IS_CLOUD && process.env.NODE_ENV === "production",
			password: {
				async hash(password) {
					return bcrypt.hashSync(password, 10);
				},
				async verify({ hash, password }) {
					return bcrypt.compareSync(password, hash);
				},
			},
			sendResetPassword: async ({ user, url }) => {
				const safeUrl = await rewriteToCanonicalOrigin(url);
				await sendResetPasswordEmail({
					email: user.email,
					resetUrl: safeUrl,
				});
			},
			onPasswordReset: async ({ user }, request) => {
				await auditAccountEvent(
					{ userId: user.id },
					{
						action: "reset",
						resourceType: "password",
						resourceId: user.id,
						resourceName: user.email,
						metadata: { method: "Email link" },
						operation: "/reset-password",
						request: {
							...requestNetworkFields(request?.headers),
							authMethod: "anonymous",
						},
					},
				);
			},
		},
		databaseHooks: {
			user: {
				create: {
					before: async (_user, context) => {
						if (context?.path.includes("/scim")) {
							const scimContext = context.context as {
								scimProvider?: { organizationId?: string | null };
							};
							await assertOrganizationHasRoom(
								scimContext.scimProvider?.organizationId,
							);
							return { data: { emailVerified: true } };
						}
						// Checked before the user row exists, so a full organization
						// doesn't leave an SSO user behind with no membership.
						if (context?.path.includes("/sso")) {
							await assertOrganizationHasRoom(
								await findSsoProviderOrganizationId(context.params?.providerId),
							);
						}
						if (IS_CLOUD && (await isDisposableEmail(_user.email))) {
							throw new APIError("BAD_REQUEST", {
								message: DISPOSABLE_EMAIL_MESSAGE,
							});
						}
						if (!IS_CLOUD) {
							const xDokployToken =
								context?.request?.headers?.get("x-dokploy-token");
							if (xDokployToken) {
								let invitation: Awaited<ReturnType<typeof getUserByToken>>;
								try {
									invitation = await getUserByToken(xDokployToken);
								} catch {
									throw new APIError("BAD_REQUEST", {
										message: "Invalid invitation token",
									});
								}
								if (invitation.isExpired) {
									throw new APIError("BAD_REQUEST", {
										message: "Invitation has expired",
									});
								}
								if (invitation.status !== "pending") {
									throw new APIError("BAD_REQUEST", {
										message: "Invitation has already been used",
									});
								}
								if (
									_user.email.toLowerCase().trim() !==
									invitation.email.toLowerCase().trim()
								) {
									throw new APIError("BAD_REQUEST", {
										message: "Email does not match invitation",
									});
								}
							} else {
								const isSSORequest = context?.path.includes("/sso");
								if (isSSORequest) {
									return;
								}
								const isAdminPresent = await db.query.member.findFirst({
									where: eq(schema.member.role, "owner"),
								});
								if (isAdminPresent) {
									throw new APIError("BAD_REQUEST", {
										message: "Admin is already created",
									});
								}
							}
						}
					},
					after: async (user, context) => {
						const isSSORequest = context?.path.includes("/sso");
						const isSCIMRequest = context?.path.includes("/scim");
						const isAdminPresent = await db.query.member.findFirst({
							where: eq(schema.member.role, "owner"),
						});

						if (!IS_CLOUD && !isAdminPresent) {
							await updateWebServerSettings({
								serverIp: await getPublicIpWithFallback(),
								instanceOwnerId: user.id,
							});
						}

						if (IS_CLOUD) {
							try {
								const hutk = getHubSpotUTK(
									context?.request?.headers?.get("cookie") || undefined,
								);
								// Cast to include additional fields
								const userWithFields = user as typeof user & {
									lastName?: string;
								};
								const hubspotSuccess = await submitToHubSpot(
									{
										email: user.email,
										firstName: user.name || "", // name is mapped to firstName column
										lastName: userWithFields.lastName || "",
									},
									hutk,
								);
								if (!hubspotSuccess) {
									console.error("Failed to submit to HubSpot");
								}
							} catch (error) {
								console.error("Error submitting to HubSpot", error);
							}
						}

						if (isSCIMRequest) {
							const membership = await db.query.member.findFirst({
								where: eq(schema.member.userId, user.id),
							});
							if (membership) {
								const defaultRole = await resolveOrganizationDefaultRole(
									membership.organizationId,
								);
								if (defaultRole !== membership.role) {
									await db
										.update(schema.member)
										.set({ role: defaultRole })
										.where(eq(schema.member.id, membership.id));
								}
							}
							return;
						}

						if (isSSORequest) {
							const providerId = context?.params?.providerId;
							if (!providerId) {
								throw new APIError("BAD_REQUEST", {
									message: "Provider ID is required",
								});
							}
							const provider = await db.query.ssoProvider.findFirst({
								where: eq(schema.ssoProvider.providerId, providerId),
							});

							if (!provider) {
								throw new APIError("BAD_REQUEST", {
									message: "Provider not found",
								});
							}
							if (provider.organizationId) {
								const joined = await joinOrganizationWithinLimit({
									userId: user.id,
									organizationId: provider.organizationId,
									role: await resolveOrganizationDefaultRole(
										provider.organizationId,
									),
									isDefault: true,
								});
								if (joined === "full") throw organizationFullError();
							}
						}

						if (IS_CLOUD || !isAdminPresent) {
							const createdOrganization = await db.transaction(async (tx) => {
								const organization = await tx
									.insert(schema.organization)
									.values({
										name: "My Organization",
										ownerId: user.id,
										createdAt: new Date(),
									})
									.returning()
									.then((res) => res[0]);

								await tx.insert(schema.member).values({
									userId: user.id,
									organizationId: organization?.id || "",
									role: "owner",
									createdAt: new Date(),
									isDefault: !isSSORequest,
								});

								return organization;
							});

							if (IS_CLOUD) {
								void captureEvent({
									distinctId: user.id,
									event: "user_signed_up",
									organizationId: createdOrganization?.id,
									sessionId: getPostHogSessionId(context?.request?.headers),
									properties: {
										method: context?.path,
										$set: { email: user.email, name: user.name },
										$set_once: { signed_up_at: new Date().toISOString() },
									},
								});
							}
						}
					},
				},
			},
			session: {
				create: {
					before: async (session, context) => {
						if (IS_CLOUD) {
							const dbUser = await db.query.user.findFirst({
								where: eq(schema.user.id, session.userId),
								columns: { deactivatedAt: true },
							});
							if (dbUser?.deactivatedAt) {
								throw new APIError("FORBIDDEN", {
									message: ACCOUNT_DEACTIVATED_MESSAGE,
									code: "ACCOUNT_DEACTIVATED",
								});
							}
							await recordSessionActivity(session);
						}
						// Better Auth's own SSO organization provisioning is off, because it
						// adds existing users with no member limit check. Join them here,
						// before the session exists, so a full organization refuses the
						// sign-in instead of leaving a session outside the organization.
						if (context?.path.includes("/sso")) {
							const organizationId = await findSsoProviderOrganizationId(
								context.params?.providerId,
							);
							if (organizationId) {
								const joined = await joinOrganizationWithinLimit({
									userId: session.userId,
									organizationId,
									role: await resolveOrganizationDefaultRole(organizationId),
									isDefault: false,
								});
								if (joined === "full") throw organizationFullError();
							}
						}
						// Find the default organization for this user
						// Priority: 1) isDefault=true, 2) most recently created
						const member = await db.query.member.findFirst({
							where: eq(schema.member.userId, session.userId),
							orderBy: [
								desc(schema.member.isDefault),
								desc(schema.member.createdAt),
							],
							with: {
								organization: true,
							},
						});
						const sessionUser =
							context?.path === "/sign-in/email"
								? await db.query.user.findFirst({
										where: eq(schema.user.id, session.userId),
										columns: { twoFactorEnabled: true },
									})
								: undefined;

						const { authMethod, authProviderId } = resolveAuthMethod({
							incoming: session as typeof session & {
								authMethod?: string | null;
								authProviderId?: string | null;
							},
							path: context?.path,
							params: context?.params as Record<string, string> | undefined,
							currentSession: context?.context?.session?.session as
								| { authMethod?: string | null; authProviderId?: string | null }
								| undefined,
							twoFactorEnabled: sessionUser?.twoFactorEnabled,
						});

						return {
							data: {
								...session,
								activeOrganizationId: member?.organization.id,
								authMethod,
								authProviderId,
							},
						};
					},
					after: async (session, context) => {
						const orgId = (
							session as typeof session & { activeOrganizationId?: string }
						).activeOrganizationId;
						if (!orgId) return;
						const memberRecord = await db.query.member.findFirst({
							where: and(
								eq(schema.member.userId, session.userId),
								eq(schema.member.organizationId, orgId),
							),
							with: { user: true },
						});
						if (!memberRecord) return;
						await createAuditLog({
							organizationId: orgId,
							userId: session.userId,
							userEmail: memberRecord.user.email,
							userRole: memberRecord.role,
							action: "login",
							resourceType: "session",
							metadata: {
								method: session.authMethod,
								provider: session.authProviderId,
							},
							request: {
								...requestNetworkFields(context?.headers),
								authMethod: "session",
								impersonatedBy: session.impersonatedBy as string | undefined,
							},
						});
					},
				},
				update: {
					after: async (session) => {
						// Session rows can be deleted without hooks (revoke, password change), so record activity while they are used.
						if (IS_CLOUD && session) await recordSessionActivity(session);
					},
				},
				delete: {
					after: async (session, context) => {
						const orgId = (
							session as typeof session & { activeOrganizationId?: string }
						).activeOrganizationId;
						if (!orgId) return;
						const memberRecord = await db.query.member.findFirst({
							where: and(
								eq(schema.member.userId, session.userId),
								eq(schema.member.organizationId, orgId),
							),
							with: { user: true },
						});
						if (!memberRecord) return;
						await createAuditLog({
							organizationId: orgId,
							userId: session.userId,
							userEmail: memberRecord.user.email,
							userRole: memberRecord.role,
							action: "logout",
							resourceType: "session",
							request: {
								...requestNetworkFields(context?.headers),
								authMethod: "session",
								impersonatedBy: session.impersonatedBy as string | undefined,
							},
						});
					},
				},
			},
		},
		session: {
			expiresIn: 60 * 60 * 24 * 3,
			updateAge: 60 * 60 * 24,
			additionalFields: {
				authMethod: { type: "string", required: false, input: false },
				authProviderId: { type: "string", required: false, input: false },
			},
		},
		user: {
			modelName: "user",
			fields: {
				name: "firstName", // Map better-auth's default 'name' field to 'firstName' column
			},
			additionalFields: {
				role: {
					type: "string",
					// required: true,
					input: false,
				},
				ownerId: {
					type: "string",
					// required: true,
					input: false,
				},
				allowImpersonation: {
					fieldName: "allowImpersonation",
					type: "boolean",
					defaultValue: false,
				},
				lastName: {
					type: "string",
					required: false,
					input: true,
					defaultValue: "",
				},
				enableEnterpriseFeatures: {
					type: "boolean",
					required: false,
					input: false,
				},
				isValidEnterpriseLicense: {
					type: "boolean",
					required: false,
					input: false,
				},
			},
		},
		plugins: [
			apiKey({
				enableMetadata: true,
				references: "user",
			}),
			oauthProvider({
				loginPage: "/api/mcp-oauth/login",
				consentPage: "/api/mcp-oauth/consent",
				scopes: [...MCP_SCOPES],
				grantTypes: ["authorization_code", "refresh_token"],
				// Opaque tokens live in the database, so revoking one takes effect at once.
				disableJwtPlugin: true,
				accessTokenExpiresIn: 60 * 60,
				refreshTokenExpiresIn: 60 * 60 * 24 * 30,
				prefix: { opaqueAccessToken: MCP_ACCESS_TOKEN_PREFIX },
				storeTokens: { hash: async (token) => hashOAuthToken(token) },
				allowDynamicClientRegistration: true,
				// MCP clients register themselves before any user is involved.
				allowUnauthenticatedClientRegistration: true,
				postLogin: {
					page: "/api/mcp-oauth/consent",
					shouldRedirect: () => false,
					consentReferenceId: ({ user, session }) =>
						assertCanAuthorizeMcpClient(user, session),
				},
			}),
			sso({
				trustEmailVerified: true,
				// Dokploy adds SSO members itself, within the member limit: on
				// sign-up in user.create.after and on every SSO sign-in in
				// session.create.before.
				organizationProvisioning: { disabled: true },
			}),
			scim({
				beforeSCIMTokenGenerated: async ({ user }) => {
					const dbUser = await db.query.user.findFirst({
						where: eq(schema.user.id, user.id),
						columns: { enableEnterpriseFeatures: true },
					});

					if (!dbUser?.enableEnterpriseFeatures) {
						throw new APIError("FORBIDDEN", {
							message: "SCIM provisioning requires an enterprise license",
						});
					}
				},
			}),
			twoFactor(),
			passkey(),
			organization({
				ac,
				roles: {
					owner: ownerRole,
					admin: adminRole,
					member: memberRole,
				},
				dynamicAccessControl: {
					enabled: true,
					maximumRolesPerOrganization: 10,
				},
				membershipLimit: (_user, organization) =>
					getOrganizationMembershipLimit(organization.id),
				organizationHooks: {
					beforeRemoveMember: async ({ member, organization }) => {
						await transferGitProvidersToOrganizationOwner(
							member.userId,
							organization.id,
						);
					},
				},
			}),
			admin(
				IS_CLOUD
					? {
							adminUserIds: getRootAdminIds(),
							roles: {},
						}
					: { adminRoles: [] },
			),
		],
	});

const globalForAuth = globalThis as unknown as {
	betterAuthInstance?: ReturnType<typeof createBetterAuth>;
};

if (!globalForAuth.betterAuthInstance) {
	globalForAuth.betterAuthInstance = createBetterAuth();
}

const { handler, api } = globalForAuth.betterAuthInstance;

const _auth = {
	handler,
	createApiKey: api.createApiKey,
	registerSSOProvider: api.registerSSOProvider,
	updateSSOProvider: api.updateSSOProvider,
	generateSCIMToken: api.generateSCIMToken,
	listSCIMProviderConnections: api.listSCIMProviderConnections,
	deleteSCIMProviderConnection: api.deleteSCIMProviderConnection,
	verifyPassword: api.verifyPassword,
	verifyTOTP: api.verifyTOTP,
};

export type AuthType = typeof _auth;
export const auth: AuthType = _auth;

// The OpenAPI handler and the tRPC context both validate the same request;
// without this an API key's usage counters would be consumed twice per call.
const validatedRequests = new WeakMap<
	IncomingMessage,
	ReturnType<typeof resolveRequest>
>();

/** Accepts restricted API keys: the caller must run through the tRPC middlewares that enforce them. */
export const validateApiRequest = (
	request: IncomingMessage,
	{ allowOAuth = false }: { allowOAuth?: boolean } = {},
) => {
	let result = validatedRequests.get(request);
	if (!result) {
		result = resolveRequest(request, allowOAuth);
		validatedRequests.set(request, result);
	}
	return result;
};

export const validateRequest = async (
	request: IncomingMessage,
	options?: { allowOAuth?: boolean },
) => {
	const result = await validateApiRequest(request, options);
	return result.session && "restrictedApiKey" in result.session
		? { session: null, user: null }
		: result;
};

const buildOrganizationBoundRequest = (
	user: typeof schema.user.$inferSelect,
	member: typeof schema.member.$inferSelect & {
		organization: typeof schema.organization.$inferSelect;
	},
	credential: {
		apiKeyId?: string;
		oauthClientId?: string;
		restrictedApiKey?: RestrictedApiKey;
	},
) => ({
	session: {
		userId: user.id,
		activeOrganizationId: member.organizationId,
		...credential,
		signInBlock: null as SignInBlock,
	},
	user: {
		id: user.id,
		name: user.firstName, // Map firstName back to name for better-auth
		email: user.email,
		emailVerified: user.emailVerified,
		image: user.image,
		createdAt: user.createdAt,
		updatedAt: user.updatedAt,
		twoFactorEnabled: user.twoFactorEnabled,
		role: credential.restrictedApiKey?.member.role ?? (member.role || "member"),
		ownerId: member.organization.ownerId || user.id,
		enableEnterpriseFeatures: user.enableEnterpriseFeatures,
		isValidEnterpriseLicense: user.isValidEnterpriseLicense,
	},
});

const resolveRequest = async (
	request: IncomingMessage,
	allowOAuth: boolean,
) => {
	const apiKey = request.headers["x-api-key"] as string;
	if (apiKey) {
		try {
			const { valid, key, error } = await api.verifyApiKey({
				body: {
					key: apiKey,
				},
			});

			if (error?.code === "RATE_LIMITED" || error?.code === "USAGE_EXCEEDED") {
				const tryAgainIn = (error as { details?: { tryAgainIn?: number } })
					.details?.tryAgainIn;
				return {
					session: null,
					user: null,
					rateLimited: {
						retryAfterSeconds: tryAgainIn ? Math.ceil(tryAgainIn / 1000) : null,
					},
				};
			}

			if (error) {
				throw new Error(error.message?.toString() || "Error verifying API key");
			}
			if (!valid || !key) {
				return {
					session: null,
					user: null,
				};
			}

			const apiKeyRecord = await db.query.apikey.findFirst({
				where: eq(schema.apikey.id, key.id),
				with: {
					user: true,
				},
			});

			if (!apiKeyRecord || apiKeyRecord.user.deactivatedAt) {
				return {
					session: null,
					user: null,
				};
			}

			const organizationId = getApiKeyOrganizationId(apiKeyRecord.metadata);

			if (!organizationId) {
				return {
					session: null,
					user: null,
					missingOrganization: true as const,
				};
			}

			const member = await db.query.member.findFirst({
				where: and(
					eq(schema.member.userId, apiKeyRecord.user.id),
					eq(schema.member.organizationId, organizationId),
				),
				with: {
					organization: true,
					user: true,
				},
			});

			if (!member) {
				return {
					session: null,
					user: null,
				};
			}

			const restrictedApiKey =
				apiKeyRecord.access &&
				(await restrictApiKey(apiKeyRecord.id, apiKeyRecord.access, member));
			if (apiKeyRecord.access && !restrictedApiKey) {
				return {
					session: null,
					user: null,
				};
			}

			return buildOrganizationBoundRequest(apiKeyRecord.user, member, {
				apiKeyId: apiKeyRecord.id,
				...(restrictedApiKey && { restrictedApiKey }),
			});
		} catch (error) {
			console.error("Error verifying API key", error);
			return {
				session: null,
				user: null,
			};
		}
	}

	const bearer = request.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
	if (allowOAuth && bearer?.startsWith(MCP_ACCESS_TOKEN_PREFIX)) {
		const grant = await resolveOAuthAccessToken(bearer);
		if (!grant) return { session: null, user: null };
		return buildOrganizationBoundRequest(grant.user, grant.member, {
			oauthClientId: grant.clientId,
		});
	}

	// If no API key, proceed with normal session validation
	const session = await api.getSession({
		headers: new Headers({
			cookie: request.headers.cookie || "",
		}),
	});

	if (!session?.session || !session.user) {
		return {
			session: null,
			user: null,
		};
	}

	let signInBlock: SignInBlock = null;
	if (session?.user) {
		const member = await db.query.member.findFirst({
			where: and(
				eq(schema.member.userId, session.user.id),
				...(session.session.activeOrganizationId
					? [
							eq(
								schema.member.organizationId,
								session.session.activeOrganizationId || "",
							),
						]
					: []),
			),
			orderBy: [desc(schema.member.isDefault), desc(schema.member.createdAt)],
			with: {
				organization: true,
				user: true,
			},
		});

		if (member?.user.deactivatedAt) {
			return {
				session: null,
				user: null,
			};
		}

		session.user.role = member?.role || "member";
		session.user.enableEnterpriseFeatures =
			member?.user.enableEnterpriseFeatures || false;
		session.user.isValidEnterpriseLicense =
			member?.user.isValidEnterpriseLicense || false;
		session.session.activeOrganizationId = member?.organization.id || "";
		if (member) {
			session.user.ownerId = member.organization.ownerId;
		} else {
			session.user.ownerId = session.user.id;
		}
		if (member) {
			signInBlock = await computeSignInBlock({
				requirement: member.organization.signInRequirement,
				organizationId: member.organization.id,
				user: session.user,
				session: session.session,
				isApiKeyRequest: false,
			});
		}
	}

	return { ...session, session: { ...session.session, signInBlock } };
};
