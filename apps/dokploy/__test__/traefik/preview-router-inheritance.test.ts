import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ApplicationNested, Domain } from "@dokploy/server";
import {
	createRouterConfig,
	extractInheritedWebsecureDefaults,
	forwardAuthMiddlewareName,
	manageDomain,
} from "@dokploy/server";
import type { FileConfig } from "@dokploy/server/utils/traefik/file-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse, stringify } from "yaml";

const remoteFiles = vi.hoisted(() => new Map<string, string>());

const normalizePath = (p: string) => p.replaceAll("\\", "/");

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => {
	const actual =
		await importOriginal<
			typeof import("@dokploy/server/utils/process/execAsync")
		>();
	return {
		...actual,
		execAsyncRemote: vi.fn(async (_serverId: string, command: string) => {
			const file = command.match(/cat '?([^';\s]+)/)?.[1];
			return {
				stdout: (file && remoteFiles.get(normalizePath(file))) || "",
				stderr: "",
			};
		}),
		writeFileRemote: vi.fn(
			async (_serverId: string, filePath: string, content: string) => {
				remoteFiles.set(normalizePath(filePath), content);
			},
		),
	};
});

const baseApp = (appName: string, serverId: string | null = null) =>
	({
		appName,
		serverId,
		redirects: [],
		security: [],
	}) as unknown as ApplicationNested;

const previewDomain: Domain = {
	applicationId: "app-1",
	certificateType: "letsencrypt",
	createdAt: "",
	domainId: "domain-preview-1",
	host: "preview-1.example.com",
	https: true,
	path: "/",
	port: 3000,
	customEntrypoint: null,
	serviceName: "",
	composeId: "",
	customCertResolver: null,
	domainType: "preview",
	uniqueConfigKey: 11,
	previewDeploymentId: "preview-1",
	internalPath: "/",
	stripPath: false,
	middlewares: null,
	forwardAuthEnabled: false,
	enabled: true,
};

const sourceConfigWithEdgeRules: FileConfig = {
	http: {
		routers: {
			"source-router-1": {
				rule: "Host(`app.example.com`)",
				service: "source-service-1",
				entryPoints: ["web"],
				middlewares: ["redirect-to-https", "web-only@file"],
				tls: { options: "ignored-web-tls@file" },
			},
			"source-router-websecure-1": {
				rule: "Host(`app.example.com`)",
				service: "source-service-1",
				entryPoints: ["websecure"],
				middlewares: [
					"redirect-to-https@file",
					"redirect-source-1",
					"cloudflare-only@file",
					"security-headers@file",
				],
				tls: {
					certResolver: "source-resolver",
					options: "  mtls@file  ",
				},
			},
			"source-router-websecure-2": {
				rule: "Host(`admin.example.com`)",
				service: "source-service-2",
				entryPoints: ["websecure"],
				middlewares: ["security-headers@file", "rate-limit@file"],
				tls: {
					options: "secondary@file",
				},
			},
		},
		services: {},
	},
};

describe("extractInheritedWebsecureDefaults", () => {
	it("returns empty defaults when source config is missing or has no routers", () => {
		expect(extractInheritedWebsecureDefaults()).toEqual({
			fileMiddlewares: [],
		});
		expect(
			extractInheritedWebsecureDefaults({ http: { routers: {} } }),
		).toEqual({
			fileMiddlewares: [],
		});
	});

	it("collects unique @file middlewares and first non-empty tls.options from websecure routers only", () => {
		expect(
			extractInheritedWebsecureDefaults(sourceConfigWithEdgeRules),
		).toEqual({
			fileMiddlewares: [
				"cloudflare-only@file",
				"security-headers@file",
				"rate-limit@file",
			],
			tlsOptions: "mtls@file",
		});
	});

	it("ignores empty or whitespace-only tls.options", () => {
		expect(
			extractInheritedWebsecureDefaults({
				http: {
					routers: {
						"r-1": {
							rule: "Host(`a.example.com`)",
							service: "s-1",
							entryPoints: ["websecure"],
							tls: { options: "   " },
						},
						"r-2": {
							rule: "Host(`b.example.com`)",
							service: "s-2",
							entryPoints: ["websecure"],
							tls: { options: "strict@file" },
						},
					},
				},
			}),
		).toEqual({
			fileMiddlewares: [],
			tlsOptions: "strict@file",
		});
	});
});

describe("createRouterConfig preview inheritance", () => {
	it("inherits @file middlewares and tls.options onto preview websecure router while preserving preview certResolver", async () => {
		const router = await createRouterConfig(
			baseApp("preview-my-app-abc123"),
			{
				...previewDomain,
				forwardAuthEnabled: true,
				middlewares: ["preview-only@file", "security-headers@file"],
			},
			"websecure",
			sourceConfigWithEdgeRules,
		);

		const faName = forwardAuthMiddlewareName("preview-my-app-abc123", 11);
		expect(router.middlewares).toEqual([
			`${faName}-errors`,
			faName,
			"cloudflare-only@file",
			"rate-limit@file",
			"preview-only@file",
			"security-headers@file",
		]);
		expect(router.tls).toEqual({
			certResolver: "letsencrypt",
			options: "mtls@file",
		});
	});

	it("inherits tls.options even when preview certificateType is none", async () => {
		const router = await createRouterConfig(
			baseApp("preview-my-app-abc123"),
			{ ...previewDomain, certificateType: "none" },
			"websecure",
			sourceConfigWithEdgeRules,
		);

		expect(router.tls).toEqual({ options: "mtls@file" });
	});

	it("does not inherit onto preview web router or non-preview application routers", async () => {
		const webRouter = await createRouterConfig(
			baseApp("preview-my-app-abc123"),
			previewDomain,
			"web",
			sourceConfigWithEdgeRules,
		);
		expect(webRouter.middlewares).toEqual(["redirect-to-https"]);
		expect(webRouter.tls).toBeUndefined();

		const appRouter = await createRouterConfig(
			baseApp("my-app"),
			{ ...previewDomain, domainType: "application" },
			"websecure",
			sourceConfigWithEdgeRules,
		);
		expect(appRouter.middlewares).toEqual([]);
		expect(appRouter.tls).toEqual({ certResolver: "letsencrypt" });
	});
});

describe.each([
	["local", null],
	["remote", "server-1"],
])("manageDomain preview inheritance (%s)", (_label, serverId) => {
	let cwd: string;

	const configPath = (name: string) =>
		serverId
			? `/etc/dokploy/traefik/dynamic/${name}.yml`
			: path.join(cwd, ".docker/traefik/dynamic", `${name}.yml`);

	const writeYaml = (name: string, config: FileConfig) => {
		const content = stringify(config);
		if (serverId) {
			remoteFiles.set(configPath(name), content);
		} else {
			fs.writeFileSync(configPath(name), content, "utf8");
		}
	};

	const readYaml = (name: string): FileConfig => {
		const content = serverId
			? remoteFiles.get(configPath(name))
			: fs.readFileSync(configPath(name), "utf8");
		return parse(content ?? "") as FileConfig;
	};

	beforeEach(() => {
		cwd = fs.mkdtempSync(path.join(os.tmpdir(), "dokploy-preview-inherit-"));
		fs.mkdirSync(path.join(cwd, ".docker/traefik/dynamic"), {
			recursive: true,
		});
		vi.spyOn(process, "cwd").mockReturnValue(cwd);
		remoteFiles.clear();
		remoteFiles.set(
			"/etc/dokploy/traefik/dynamic/middlewares.yml",
			"http:\n  middlewares: {}\n",
		);
	});

	afterEach(() => {
		vi.restoreAllMocks();
		fs.rmSync(cwd, { recursive: true, force: true });
	});

	it("loads source app config with explicit sourceAppName even when preview name is truncated", async () => {
		const sourceAppName = "very-long-application-name-exceeding-32-chars";
		const previewAppName = `preview-${sourceAppName.slice(0, 32)}-abc123`;
		writeYaml(sourceAppName, sourceConfigWithEdgeRules);

		await manageDomain(
			baseApp(previewAppName, serverId),
			previewDomain,
			sourceAppName,
		);

		const saved = readYaml(previewAppName);
		expect(
			saved.http?.routers?.[`${previewAppName}-router-11`]?.middlewares,
		).toEqual(["redirect-to-https"]);
		expect(saved.http?.routers?.[`${previewAppName}-router-11`]?.tls).toBe(
			undefined,
		);
		expect(
			saved.http?.routers?.[`${previewAppName}-router-websecure-11`],
		).toMatchObject({
			middlewares: [
				"cloudflare-only@file",
				"security-headers@file",
				"rate-limit@file",
			],
			tls: {
				certResolver: "letsencrypt",
				options: "mtls@file",
			},
		});
	});

	it("falls back to deriving source app name when sourceAppName is omitted", async () => {
		const sourceAppName = "my-source-app";
		const previewAppName = `preview-${sourceAppName}-xyz789`;
		writeYaml(sourceAppName, sourceConfigWithEdgeRules);

		await manageDomain(baseApp(previewAppName, serverId), previewDomain);

		const saved = readYaml(previewAppName);
		expect(
			saved.http?.routers?.[`${previewAppName}-router-websecure-11`],
		).toMatchObject({
			middlewares: [
				"cloudflare-only@file",
				"security-headers@file",
				"rate-limit@file",
			],
			tls: {
				certResolver: "letsencrypt",
				options: "mtls@file",
			},
		});
	});

	it("leaves preview router unchanged when source app config does not exist", async () => {
		const previewAppName = "preview-missing-app-xyz789";

		await manageDomain(
			baseApp(previewAppName, serverId),
			previewDomain,
			"missing-app",
		);

		const saved = readYaml(previewAppName);
		expect(
			saved.http?.routers?.[`${previewAppName}-router-websecure-11`],
		).toMatchObject({
			middlewares: [],
			tls: { certResolver: "letsencrypt" },
		});
	});
});
