import { db } from "@dokploy/server/db";
import {
	account,
	apikey,
	member,
	organization,
	passkey,
	ssoProvider,
} from "@dokploy/server/db/schema";
import { and, eq, isNotNull } from "drizzle-orm";
import { IS_CLOUD } from "../constants";
import { getWebServerSettings } from "./web-server-settings";

export const TWO_FACTOR_REQUIRED = "TWO_FACTOR_REQUIRED";
export const PASSKEY_REQUIRED = "PASSKEY_REQUIRED";

export type SignInRequirement = "none" | "two_factor" | "passkey";
export type SignInBlock =
	| typeof TWO_FACTOR_REQUIRED
	| typeof PASSKEY_REQUIRED
	| null;
export type AuthMethod =
	| "password"
	| "password_2fa"
	| "passkey"
	| "sso"
	| "social"
	| "email_link"
	| "impersonation"
	| "other";

export const isSignInBlockMessage = (message: unknown) =>
	message === TWO_FACTOR_REQUIRED || message === PASSKEY_REQUIRED;

export const getSignInBlock = (input: {
	requirement: SignInRequirement;
	twoFactorEnabled: boolean;
	hasPasswordAccount: boolean;
	authMethod: string | null | undefined;
	ssoProviderBelongsToOrg: boolean;
	isApiKeyRequest: boolean;
	isImpersonated: boolean;
}): SignInBlock => {
	if (input.isApiKeyRequest || input.isImpersonated) return null;
	if (input.requirement === "two_factor") {
		return input.twoFactorEnabled || !input.hasPasswordAccount
			? null
			: TWO_FACTOR_REQUIRED;
	}
	if (input.requirement === "passkey") {
		if (input.authMethod === "passkey") return null;
		if (input.authMethod === "sso" && input.ssoProviderBelongsToOrg)
			return null;
		return PASSKEY_REQUIRED;
	}
	return null;
};

// Keys are better-auth endpoint templates (context.path), not URLs.
const SESSION_CREATING_PATHS: Record<string, AuthMethod> = {
	"/sign-in/email": "password",
	"/sign-up/email": "password",
	"/two-factor/verify-totp": "password_2fa",
	"/two-factor/verify-backup-code": "password_2fa",
	"/two-factor/verify-otp": "password_2fa",
	"/passkey/verify-authentication": "passkey",
	"/sso/callback/:providerId": "sso",
	"/sso/saml2/callback/:providerId": "sso",
	"/sso/saml2/sp/acs/:providerId": "sso",
	"/callback/:id": "social",
	"/sign-in/social": "social",
	"/verify-email": "email_link",
	"/admin/impersonate-user": "impersonation",
};

type SessionAuthFields = {
	authMethod?: string | null;
	authProviderId?: string | null;
};

// better-auth rotates sessions (2FA enable/disable, change password) by
// creating a new one, sometimes copying the old row and sometimes not.
export const resolveAuthMethod = ({
	incoming,
	path,
	params,
	currentSession,
	twoFactorEnabled,
}: {
	incoming: SessionAuthFields;
	path: string | null | undefined;
	params?: Record<string, string | undefined> | null;
	currentSession?: SessionAuthFields | null;
	twoFactorEnabled?: boolean | null;
}): { authMethod: AuthMethod; authProviderId: string | null } => {
	if (incoming.authMethod) {
		return {
			authMethod: incoming.authMethod as AuthMethod,
			authProviderId: incoming.authProviderId ?? null,
		};
	}
	const mapped = path ? SESSION_CREATING_PATHS[path] : undefined;
	// With 2FA on, better-auth deletes this session unless the device was trusted after a TOTP check.
	if (mapped === "password" && path === "/sign-in/email" && twoFactorEnabled) {
		return { authMethod: "password_2fa", authProviderId: null };
	}
	if (mapped) {
		return {
			authMethod: mapped,
			authProviderId: mapped === "sso" ? (params?.providerId ?? null) : null,
		};
	}
	if (currentSession?.authMethod) {
		return {
			authMethod: currentSession.authMethod as AuthMethod,
			authProviderId: currentSession.authProviderId ?? null,
		};
	}
	return { authMethod: "other", authProviderId: null };
};

const isPasswordSignInDisabled = async () => {
	if (IS_CLOUD) return false;
	const settings = await getWebServerSettings();
	return !!settings?.enforceSSO;
};

export const userHasPasswordAccount = async (userId: string) => {
	const row = await db.query.account.findFirst({
		where: and(
			eq(account.userId, userId),
			eq(account.providerId, "credential"),
			isNotNull(account.password),
		),
		columns: { id: true },
	});
	return !!row;
};

const ssoProviderBelongsToOrg = async (
	providerId: string | null | undefined,
	organizationId: string,
) => {
	if (!providerId) return false;
	const provider = await db.query.ssoProvider.findFirst({
		where: eq(ssoProvider.providerId, providerId),
		columns: { organizationId: true },
	});
	return provider?.organizationId === organizationId;
};

export type SignInSessionInfo = {
	authMethod?: string | null;
	authProviderId?: string | null;
	impersonatedBy?: string | null;
};

// Lazy lookups: the common path (requirement "none") costs no extra queries.
export const computeSignInBlock = async ({
	requirement,
	organizationId,
	user,
	session,
	isApiKeyRequest,
}: {
	requirement: SignInRequirement | null | undefined;
	organizationId: string;
	user: { id: string; twoFactorEnabled?: boolean | null };
	session: SignInSessionInfo;
	isApiKeyRequest: boolean;
}): Promise<SignInBlock> => {
	const level = requirement ?? "none";
	if (level === "none" || isApiKeyRequest || session.impersonatedBy)
		return null;

	const twoFactorEnabled = !!user.twoFactorEnabled;
	const hasPasswordAccount =
		level === "two_factor" && !twoFactorEnabled
			? (await userHasPasswordAccount(user.id)) &&
				!(await isPasswordSignInDisabled())
			: true;
	const providerInOrg =
		level === "passkey" && session.authMethod === "sso"
			? await ssoProviderBelongsToOrg(session.authProviderId, organizationId)
			: false;

	return getSignInBlock({
		requirement: level,
		twoFactorEnabled,
		hasPasswordAccount,
		authMethod: session.authMethod,
		ssoProviderBelongsToOrg: providerInOrg,
		isApiKeyRequest,
		isImpersonated: !!session.impersonatedBy,
	});
};

export const getSignInBlockForOrg = async ({
	organizationId,
	user,
	session,
	isApiKeyRequest,
}: {
	organizationId: string | null | undefined;
	user: { id: string; twoFactorEnabled?: boolean | null };
	session: SignInSessionInfo;
	isApiKeyRequest: boolean;
}): Promise<SignInBlock> => {
	if (!organizationId || isApiKeyRequest) return null;
	const org = await db.query.organization.findFirst({
		where: eq(organization.id, organizationId),
		columns: { signInRequirement: true },
	});
	if (!org) return null;
	return computeSignInBlock({
		requirement: org.signInRequirement,
		organizationId,
		user,
		session,
		isApiKeyRequest,
	});
};

export const getUserOrganizationsRequiring = async (
	userId: string,
	requirement: Exclude<SignInRequirement, "none">,
) => {
	const rows = await db
		.select({ id: organization.id, name: organization.name })
		.from(member)
		.innerJoin(organization, eq(member.organizationId, organization.id))
		.where(
			and(
				eq(member.userId, userId),
				eq(organization.signInRequirement, requirement),
			),
		);
	return rows;
};

export const userHasPasskey = async (userId: string) => {
	const row = await db.query.passkey.findFirst({
		where: eq(passkey.userId, userId),
		columns: { id: true },
	});
	return !!row;
};

// Mirrors the passkey branch of the compliance rule: someone holding only the
// password must not be able to add their own passkey to a protected account,
// nor remove a passkey or enroll a TOTP to get there.
export const canChangeSignInFactors = async ({
	user,
	session,
}: {
	user: { id: string; twoFactorEnabled?: boolean | null };
	session: SignInSessionInfo;
}) => {
	const orgs = await getUserOrganizationsRequiring(user.id, "passkey");
	if (orgs.length === 0) return true;
	if (session.authMethod === "passkey") return true;
	if (session.authMethod === "sso") {
		for (const org of orgs) {
			if (await ssoProviderBelongsToOrg(session.authProviderId, org.id))
				return true;
		}
	}
	if (session.authMethod === "password_2fa") return true;
	if (user.twoFactorEnabled) return false;
	return !(await userHasPasskey(user.id));
};

export const countActiveApiKeysByUser = async (organizationId: string) => {
	const rows = await db
		.select({
			referenceId: apikey.referenceId,
			metadata: apikey.metadata,
			enabled: apikey.enabled,
			expiresAt: apikey.expiresAt,
		})
		.from(apikey)
		.innerJoin(
			member,
			and(
				eq(member.userId, apikey.referenceId),
				eq(member.organizationId, organizationId),
			),
		);
	const now = Date.now();
	const counts = new Map<string, number>();
	for (const row of rows) {
		if (row.enabled === false) continue;
		if (row.expiresAt && row.expiresAt.getTime() < now) continue;
		let orgId: string | undefined;
		try {
			orgId = JSON.parse(row.metadata || "{}")?.organizationId;
		} catch {
			continue;
		}
		if (orgId !== organizationId) continue;
		counts.set(row.referenceId, (counts.get(row.referenceId) ?? 0) + 1);
	}
	return counts;
};
