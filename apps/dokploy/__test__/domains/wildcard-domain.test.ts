import type { ApplicationNested, Domain } from "@dokploy/server";
import {
	assertWildcardCertificate,
	createRouterConfig,
	domainCompose,
	domain as domainSchema,
	validateDomain,
	WILDCARD_CERTIFICATE_MESSAGE,
} from "@dokploy/server";
import { afterEach, describe, expect, test, vi } from "vitest";

const dnsMocks = vi.hoisted(() => ({
	resolve4: vi.fn(),
	resolve6: vi.fn(),
}));

vi.mock("node:dns", () => ({
	default: {
		resolve4: dnsMocks.resolve4,
		resolve6: dnsMocks.resolve6,
	},
}));

const app = {
	appName: "my-app",
	redirects: [],
	security: [],
} as unknown as ApplicationNested;

const baseDomain: Domain = {
	applicationId: "app-1",
	certificateType: "none",
	createdAt: "",
	domainId: "domain-1",
	host: "app.example.com",
	https: false,
	path: null,
	port: 3000,
	customEntrypoint: null,
	serviceName: "",
	composeId: "",
	customCertResolver: null,
	domainType: "application",
	uniqueConfigKey: 7,
	previewDeploymentId: "",
	internalPath: "/",
	stripPath: false,
	middlewares: null,
	forwardAuthEnabled: false,
	enabled: true,
};

const wildcardDomain = (overrides: Partial<Domain> = {}): Domain => ({
	...baseDomain,
	host: "*.example.com",
	https: true,
	certificateType: "custom",
	customCertResolver: "letsencrypt-dns",
	...overrides,
});

const hostIssues = (
	result: ReturnType<typeof domainSchema.safeParse>,
	path: string,
) =>
	result.success ? [] : result.error.issues.filter((i) => i.path[0] === path);

describe("domain host validation", () => {
	afterEach(() => {
		vi.clearAllMocks();
	});

	test("accepts a wildcard host as the leftmost label", () => {
		const parsed = domainSchema.parse({
			host: "*.example.com",
			customCertResolver: "",
		});

		expect(parsed.host).toBe("*.example.com");
	});

	test("accepts a wildcard host on a compose domain", () => {
		const parsed = domainCompose.parse({
			host: "*.example.com",
			customCertResolver: "",
			serviceName: "web",
		});

		expect(parsed.host).toBe("*.example.com");
	});

	test.each([
		["*.com", "a wildcard needs a registrable domain behind it"],
		["**.example.com", "only one wildcard label is allowed"],
		["app.*.example.com", "the wildcard must be the leftmost label"],
		["*example.com", "the wildcard needs a dot"],
		["*.", "the wildcard needs a domain"],
	])("rejects %s (%s)", (host) => {
		const result = domainSchema.safeParse({ host, customCertResolver: "" });

		expect(result.success).toBe(false);
		expect(hostIssues(result, "host")).toHaveLength(1);
	});

	test("keeps accepting a plain hostname", () => {
		const parsed = domainSchema.parse({
			host: "app.example.com",
			customCertResolver: "",
		});

		expect(parsed.host).toBe("app.example.com");
	});

	test("refuses a wildcard on the built-in Let's Encrypt resolver", () => {
		const result = domainSchema.safeParse({
			host: "*.example.com",
			https: true,
			certificateType: "letsencrypt",
			customCertResolver: "",
		});

		expect(result.success).toBe(false);
		const issues = hostIssues(result, "certificateType");
		expect(issues).toHaveLength(1);
		expect(issues[0]?.message).toBe(WILDCARD_CERTIFICATE_MESSAGE);
	});

	test("allows a wildcard on a custom resolver", () => {
		const result = domainSchema.safeParse({
			host: "*.example.com",
			https: true,
			certificateType: "custom",
			customCertResolver: "letsencrypt-dns",
		});

		expect(result.success).toBe(true);
	});

	test("allows a wildcard without HTTPS", () => {
		const result = domainSchema.safeParse({
			host: "*.example.com",
			https: false,
			certificateType: "none",
			customCertResolver: "",
		});

		expect(result.success).toBe(true);
	});
});

describe("createRouterConfig for a wildcard domain", () => {
	test("keeps the wildcard in the Host matcher", async () => {
		const config = await createRouterConfig(app, wildcardDomain(), "websecure");

		expect(config.rule).toBe("Host(`*.example.com`)");
	});

	test("keeps the path prefix next to the host rule", async () => {
		const config = await createRouterConfig(
			app,
			wildcardDomain({ path: "/api" }),
			"websecure",
		);

		expect(config.rule).toBe("Host(`*.example.com`) && PathPrefix(`/api`)");
	});

	test("asks the resolver for the wildcard certificate", async () => {
		const config = await createRouterConfig(app, wildcardDomain(), "websecure");

		expect(config.tls).toEqual({
			certResolver: "letsencrypt-dns",
			domains: [{ main: "*.example.com" }],
		});
	});

	test("leaves a plain hostname on Host()", async () => {
		const config = await createRouterConfig(app, baseDomain, "websecure");

		expect(config.rule).toBe("Host(`app.example.com`)");
		expect(config.tls).toBeUndefined();
	});

	test("punycodes the wildcard suffix", async () => {
		const config = await createRouterConfig(
			app,
			wildcardDomain({ host: "*.тест.рф" }),
			"websecure",
		);

		expect(config.rule).toBe("Host(`*.xn--e1aybc.xn--p1ai`)");
		expect(config.tls?.domains).toEqual([{ main: "*.xn--e1aybc.xn--p1ai" }]);
	});
});

describe("validateDomain for a wildcard domain", () => {
	afterEach(() => {
		vi.clearAllMocks();
	});

	test("does not resolve the wildcard host itself", async () => {
		const result = await validateDomain("*.example.com", ["10.0.0.10"]);

		expect(result.isValid).toBe(true);
		expect(result.error).toContain("*.example.com");
		expect(dnsMocks.resolve4).not.toHaveBeenCalled();
		expect(dnsMocks.resolve6).not.toHaveBeenCalled();
	});
});

describe("assertWildcardCertificate", () => {
	test("refuses a wildcard on the built-in Let's Encrypt resolver", () => {
		expect(() =>
			assertWildcardCertificate({
				host: "*.example.com",
				https: true,
				certificateType: "letsencrypt",
			}),
		).toThrow(WILDCARD_CERTIFICATE_MESSAGE);
	});

	test("allows a wildcard on a custom resolver", () => {
		expect(() =>
			assertWildcardCertificate({
				host: "*.example.com",
				https: true,
				certificateType: "custom",
			}),
		).not.toThrow();
	});

	test("allows a wildcard without HTTPS", () => {
		expect(() =>
			assertWildcardCertificate({
				host: "*.example.com",
				https: false,
				certificateType: "letsencrypt",
			}),
		).not.toThrow();
	});

	test("allows a plain host on the built-in resolver", () => {
		expect(() =>
			assertWildcardCertificate({
				host: "app.example.com",
				https: true,
				certificateType: "letsencrypt",
			}),
		).not.toThrow();
	});
});
