import {
	assertCanAuthorizeMcpClient,
	getMcpOAuthConfig,
	getMcpOAuthMetadata,
	getMcpResourceMetadata,
	isMcpResource,
} from "@dokploy/server/services/mcp-oauth";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isAllowedForOAuthClient } from "@/server/api/utils/oauth-access";
import { buildMcpResumeUrl, decodeMcpRequest } from "../../src/lib/mcp-oauth";

const state = vi.hoisted(() => ({
	settings: {} as Record<string, unknown>,
	block: null as string | null,
	hasApiPermission: true,
}));

vi.mock("@dokploy/server/services/web-server-settings", () => ({
	getWebServerSettings: vi.fn(async () => state.settings),
}));
vi.mock("@dokploy/server/services/sign-in-requirement", () => ({
	getSignInBlockForOrg: vi.fn(async () => state.block),
}));
vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(async () => {
		if (!state.hasApiPermission) throw new Error("denied");
	}),
}));

const encode = (query: string) => Buffer.from(query).toString("base64url");

beforeEach(() => {
	delete process.env.BETTER_AUTH_URL;
	state.settings = {
		host: "dokploy.example.com",
		https: true,
		mcpEnabled: true,
	};
	state.block = null;
	state.hasApiPermission = true;
});

describe("MCP OAuth configuration", () => {
	it("is off until it is enabled", async () => {
		state.settings.mcpEnabled = false;
		expect(await getMcpOAuthConfig()).toBeNull();
		expect(await getMcpOAuthMetadata()).toBeNull();
		expect(await getMcpResourceMetadata()).toBeNull();
	});

	it("stays off without HTTPS", async () => {
		state.settings.https = false;
		expect(await getMcpOAuthConfig()).toBeNull();
	});

	it("points clients from the MCP server to the sign-in server", async () => {
		expect(await getMcpResourceMetadata()).toMatchObject({
			resource: "https://dokploy.example.com/api/mcp",
			authorization_servers: ["https://dokploy.example.com/api/auth"],
		});
	});

	it("builds every endpoint from the configured domain", async () => {
		const metadata = await getMcpOAuthMetadata();
		expect(metadata?.issuer).toBe("https://dokploy.example.com/api/auth");
		expect(metadata?.token_endpoint).toBe(
			"https://dokploy.example.com/api/auth/oauth2/token",
		);
	});

	it("only accepts the configured resource", () => {
		const config = {
			resourceUrl: "https://mcp.example.com/mcp",
			issuer: "https://dokploy.example.com/api/auth",
		};
		expect(isMcpResource("https://mcp.example.com/mcp/", config)).toBe(true);
		expect(isMcpResource("https://evil.example.com/mcp", config)).toBe(false);
		expect(isMcpResource("https://mcp.example.com/mcp2", config)).toBe(false);
	});
});

describe("authorizing a client", () => {
	const user = { id: "user-1" };
	const session = { activeOrganizationId: "org-1" };

	it("binds the client to the active organization", async () => {
		expect(await assertCanAuthorizeMcpClient(user, session)).toBe("org-1");
	});

	it.each([
		["no organization is selected", () => ({})],
		[
			"the user is being impersonated",
			() => ({ ...session, impersonatedBy: "admin" }),
		],
		[
			"the sign-in requirement is not met",
			() => {
				state.block = "PASSKEY_REQUIRED";
				return session;
			},
		],
		[
			"the member has no API access",
			() => {
				state.hasApiPermission = false;
				return session;
			},
		],
	])("is refused when %s", async (_name, arrange) => {
		await expect(
			assertCanAuthorizeMcpClient(user, arrange()),
		).rejects.toThrow();
	});
});

describe("what a connected app can call", () => {
	it.each([
		"user.createApiKey",
		"user.update",
		"organization.all",
		"organization.setDefault",
		"scim.generateToken",
		"sso.register",
		"mcp.revokeConnection",
		"cloudServer.create",
	])("blocks %s", (path) => {
		expect(isAllowedForOAuthClient(path)).toBe(false);
	});

	it.each(["project.all", "application.deploy", "organization.active"])(
		"allows %s",
		(path) => {
			expect(isAllowedForOAuthClient(path)).toBe(true);
		},
	);
});

describe("resuming after sign-in", () => {
	it("keeps the state untouched and drops the signature", () => {
		const url = buildMcpResumeUrl(
			encode("client_id=abc&state=1e5&sig=x&exp=1&ba_iat=2"),
		);
		expect(url).toBe("/api/auth/oauth2/authorize?client_id=abc&state=1e5");
	});

	it.each([null, "", "%%%", encode("next=https://evil.example.com")])(
		"ignores %s",
		(value) => {
			expect(decodeMcpRequest(value)).toBeNull();
			expect(buildMcpResumeUrl(value)).toBeNull();
		},
	);
});
