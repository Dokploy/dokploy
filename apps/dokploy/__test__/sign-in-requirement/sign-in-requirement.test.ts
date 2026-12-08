import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	passwordAccount: true,
	passkey: false,
	ssoProviderOrg: null as string | null,
	passkeyOrgs: [] as { id: string; name: string }[],
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			account: {
				findFirst: vi.fn(async () =>
					state.passwordAccount ? { id: "acc" } : undefined,
				),
			},
			passkey: {
				findFirst: vi.fn(async () => (state.passkey ? { id: "pk" } : undefined)),
			},
			ssoProvider: {
				findFirst: vi.fn(async () =>
					state.ssoProviderOrg
						? { organizationId: state.ssoProviderOrg }
						: undefined,
				),
			},
		},
		select: vi.fn(() => ({
			from: () => ({
				innerJoin: () => ({ where: async () => state.passkeyOrgs }),
			}),
		})),
	},
}));

vi.mock("@dokploy/server/services/web-server-settings", () => ({
	getWebServerSettings: vi.fn(async () => ({ enforceSSO: false })),
}));

import {
	canChangeSignInFactors,
	computeSignInBlock,
	getSignInBlock,
	PASSKEY_REQUIRED,
	resolveAuthMethod,
	TWO_FACTOR_REQUIRED,
} from "@dokploy/server/services/sign-in-requirement";

const base = {
	twoFactorEnabled: false,
	hasPasswordAccount: true,
	authMethod: "password",
	ssoProviderBelongsToOrg: false,
	isApiKeyRequest: false,
	isImpersonated: false,
};

describe("getSignInBlock", () => {
	it("never blocks when the organization requires nothing", () => {
		expect(getSignInBlock({ ...base, requirement: "none" })).toBeNull();
	});

	it("blocks password users without 2FA", () => {
		expect(getSignInBlock({ ...base, requirement: "two_factor" })).toBe(
			TWO_FACTOR_REQUIRED,
		);
	});

	it("lets users with 2FA or without a password through", () => {
		expect(
			getSignInBlock({
				...base,
				requirement: "two_factor",
				twoFactorEnabled: true,
			}),
		).toBeNull();
		expect(
			getSignInBlock({
				...base,
				requirement: "two_factor",
				hasPasswordAccount: false,
			}),
		).toBeNull();
	});

	it("exempts API keys and impersonation", () => {
		for (const requirement of ["two_factor", "passkey"] as const) {
			expect(
				getSignInBlock({ ...base, requirement, isApiKeyRequest: true }),
			).toBeNull();
			expect(
				getSignInBlock({ ...base, requirement, isImpersonated: true }),
			).toBeNull();
		}
	});

	it("requires a passkey session or this organization's SSO", () => {
		const passkey = { ...base, requirement: "passkey" as const };
		expect(getSignInBlock({ ...passkey, authMethod: "passkey" })).toBeNull();
		expect(
			getSignInBlock({
				...passkey,
				authMethod: "sso",
				ssoProviderBelongsToOrg: true,
			}),
		).toBeNull();
		for (const authMethod of [
			"password",
			"password_2fa",
			"social",
			"email_link",
			"other",
			null,
		]) {
			expect(getSignInBlock({ ...passkey, authMethod })).toBe(
				PASSKEY_REQUIRED,
			);
		}
		expect(
			getSignInBlock({
				...passkey,
				authMethod: "sso",
				ssoProviderBelongsToOrg: false,
			}),
		).toBe(PASSKEY_REQUIRED);
	});
});

describe("resolveAuthMethod", () => {
	it.each([
		["/sign-in/email", "password"],
		["/sign-up/email", "password"],
		["/two-factor/verify-totp", "password_2fa"],
		["/two-factor/verify-backup-code", "password_2fa"],
		["/two-factor/verify-otp", "password_2fa"],
		["/passkey/verify-authentication", "passkey"],
		["/callback/:id", "social"],
		["/sign-in/social", "social"],
		["/verify-email", "email_link"],
		["/admin/impersonate-user", "impersonation"],
		["/something-else", "other"],
	])("maps %s to %s", (path, expected) => {
		expect(resolveAuthMethod({ incoming: {}, path }).authMethod).toBe(
			expected,
		);
	});

	it.each([
		"/sso/callback/:providerId",
		"/sso/saml2/callback/:providerId",
		"/sso/saml2/sp/acs/:providerId",
	])("records the SSO provider for %s", (path) => {
		expect(
			resolveAuthMethod({
				incoming: {},
				path,
				params: { providerId: "acme" },
			}),
		).toEqual({ authMethod: "sso", authProviderId: "acme" });
	});

	it("treats a surviving email sign-in of a 2FA account as two-factor", () => {
		expect(
			resolveAuthMethod({
				incoming: {},
				path: "/sign-in/email",
				twoFactorEnabled: true,
			}).authMethod,
		).toBe("password_2fa");
	});

	it("keeps the method when better-auth copies the old session", () => {
		expect(
			resolveAuthMethod({
				incoming: { authMethod: "passkey" },
				path: "/two-factor/verify-totp",
			}).authMethod,
		).toBe("passkey");
	});

	it("inherits from the current session when the old row is not copied", () => {
		expect(
			resolveAuthMethod({
				incoming: {},
				path: "/change-password",
				currentSession: { authMethod: "sso", authProviderId: "acme" },
			}),
		).toEqual({ authMethod: "sso", authProviderId: "acme" });
	});

	it("falls back to other without a context", () => {
		expect(resolveAuthMethod({ incoming: {}, path: null }).authMethod).toBe(
			"other",
		);
	});
});

describe("computeSignInBlock", () => {
	beforeEach(() => {
		state.passwordAccount = true;
		state.ssoProviderOrg = null;
	});

	it("checks the password account only when needed", async () => {
		state.passwordAccount = false;
		expect(
			await computeSignInBlock({
				requirement: "two_factor",
				organizationId: "org-c",
				user: { id: "u1", twoFactorEnabled: false },
				session: { authMethod: "social" },
				isApiKeyRequest: false,
			}),
		).toBeNull();
	});

	it("accepts SSO only from a provider of the target organization", async () => {
		const input = {
			requirement: "passkey" as const,
			organizationId: "org-c",
			user: { id: "u1" },
			session: { authMethod: "sso", authProviderId: "acme" },
			isApiKeyRequest: false,
		};
		state.ssoProviderOrg = "org-a";
		expect(await computeSignInBlock(input)).toBe(PASSKEY_REQUIRED);
		state.ssoProviderOrg = "org-c";
		expect(await computeSignInBlock(input)).toBeNull();
	});
});

describe("canChangeSignInFactors", () => {
	beforeEach(() => {
		state.passkey = false;
		state.passkeyOrgs = [{ id: "org-c", name: "C" }];
	});

	it("is unrestricted when no organization requires passkeys", async () => {
		state.passkeyOrgs = [];
		state.passkey = true;
		expect(
			await canChangeSignInFactors({
				user: { id: "u1" },
				session: { authMethod: "password" },
			}),
		).toBe(true);
	});

	it("allows the first passkey from a password session", async () => {
		expect(
			await canChangeSignInFactors({
				user: { id: "u1", twoFactorEnabled: false },
				session: { authMethod: "password" },
			}),
		).toBe(true);
	});

	it("refuses a password-only session when the account has a passkey", async () => {
		state.passkey = true;
		expect(
			await canChangeSignInFactors({
				user: { id: "u1", twoFactorEnabled: false },
				session: { authMethod: "password" },
			}),
		).toBe(false);
	});

	it("refuses a session that skipped TOTP on an account with 2FA", async () => {
		expect(
			await canChangeSignInFactors({
				user: { id: "u1", twoFactorEnabled: true },
				session: { authMethod: "password" },
			}),
		).toBe(false);
		expect(
			await canChangeSignInFactors({
				user: { id: "u1", twoFactorEnabled: true },
				session: { authMethod: "password_2fa" },
			}),
		).toBe(true);
	});

	it("allows passkey sessions", async () => {
		state.passkey = true;
		expect(
			await canChangeSignInFactors({
				user: { id: "u1" },
				session: { authMethod: "passkey" },
			}),
		).toBe(true);
	});
});
