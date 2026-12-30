import fs from "node:fs";
import type { ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import type { ApplicationNested, Domain } from "@dokploy/server";
import {
	buildMaintenanceMiddleware,
	buildMaintenanceService,
	createRouterConfig,
	maintenanceMiddlewareName,
	maintenanceServiceName,
	manageDomain,
	removeDomain,
} from "@dokploy/server";
import type { FileConfig } from "@dokploy/server/utils/traefik/file-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import maintenanceRoute from "../../server/routes/maintenance";

const { panelUrl } = vi.hoisted(() => ({
	panelUrl: "https://panel.example.com",
}));

vi.mock("@dokploy/server/services/admin", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("@dokploy/server/services/admin")>();
	return { ...actual, getDokployUrl: vi.fn().mockResolvedValue(panelUrl) };
});

const appName = "maint-app";

const app = {
	appName,
	serverId: null,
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
	maintenanceEnabled: false,
	enabled: true,
};

describe("maintenanceServiceName", () => {
	it("is unique per app and domain", () => {
		expect(maintenanceServiceName("maint-app", 7)).toBe(
			"maint-app-maintenance-7",
		);
		expect(maintenanceServiceName("maint-app", 7)).not.toBe(
			maintenanceServiceName("maint-app", 8),
		);
	});
});

describe("buildMaintenanceService", () => {
	it("load balances to the panel on the panel's own host", () => {
		expect(buildMaintenanceService(panelUrl)).toEqual({
			loadBalancer: {
				servers: [{ url: panelUrl }],
				passHostHeader: false,
			},
		});
	});

	it("keeps the path out of the server URL, which Traefik ignores", () => {
		expect(buildMaintenanceService(panelUrl).loadBalancer.servers[0]?.url).toBe(
			panelUrl,
		);
	});
});

describe("buildMaintenanceMiddleware", () => {
	it("rewrites every request path to the maintenance page", () => {
		expect(buildMaintenanceMiddleware()).toEqual({
			replacePath: { path: "/api/maintenance" },
		});
	});
});

describe("createRouterConfig maintenance wiring", () => {
	it("proxies to the application service when maintenance is off", async () => {
		const router = await createRouterConfig(app, baseDomain, "websecure");
		expect(router.service).toBe("maint-app-service-7");
	});

	it("points the router at the maintenance service when it is on", async () => {
		const router = await createRouterConfig(
			app,
			{ ...baseDomain, maintenanceEnabled: true },
			"websecure",
		);
		expect(router.service).toBe(maintenanceServiceName("maint-app", 7));
	});

	it("rewrites the path with its own middleware while in maintenance", async () => {
		const router = await createRouterConfig(
			app,
			{ ...baseDomain, maintenanceEnabled: true },
			"websecure",
		);
		expect(router.middlewares?.[0]).toBe(
			maintenanceMiddlewareName("maint-app", 7),
		);
	});

	it("does not attach the application's path rewrites or redirects", async () => {
		const router = await createRouterConfig(
			{
				...app,
				redirects: [{ uniqueConfigKey: 3 }],
			} as unknown as ApplicationNested,
			{
				...baseDomain,
				maintenanceEnabled: true,
				path: "/app",
				stripPath: true,
				internalPath: "/internal",
			},
			"websecure",
		);
		const middlewares = router.middlewares ?? [];
		expect(middlewares.some((m) => m.startsWith("stripprefix-"))).toBe(false);
		expect(middlewares.some((m) => m.startsWith("addprefix-"))).toBe(false);
		expect(middlewares.some((m) => m.startsWith("redirect-"))).toBe(false);
	});

	it("keeps the host rule, TLS and middlewares while in maintenance", async () => {
		const router = await createRouterConfig(
			app,
			{
				...baseDomain,
				https: true,
				certificateType: "letsencrypt",
				maintenanceEnabled: true,
				middlewares: ["rate-limit@file"],
			},
			"websecure",
		);
		expect(router.rule).toBe("Host(`app.example.com`)");
		expect(router.tls).toEqual({ certResolver: "letsencrypt" });
		expect(router.middlewares).toContain("rate-limit@file");
	});
});

describe("manageDomain maintenance service", () => {
	let cwd: string;

	const readConfig = (): FileConfig =>
		parse(
			fs.readFileSync(
				path.join(cwd, ".docker/traefik/dynamic", `${appName}.yml`),
				"utf8",
			),
		) as FileConfig;

	beforeEach(() => {
		cwd = fs.mkdtempSync(path.join(os.tmpdir(), "dokploy-maintenance-"));
		fs.mkdirSync(path.join(cwd, ".docker/traefik/dynamic"), {
			recursive: true,
		});
		vi.spyOn(process, "cwd").mockReturnValue(cwd);
	});

	afterEach(() => {
		vi.restoreAllMocks();
		fs.rmSync(cwd, { recursive: true, force: true });
	});

	it("writes the maintenance service and routes the domain to it", async () => {
		await manageDomain(app, { ...baseDomain, maintenanceEnabled: true });

		const config = readConfig();
		expect(config.http?.routers?.[`${appName}-router-7`]?.service).toBe(
			maintenanceServiceName(appName, 7),
		);
		expect(
			config.http?.routers?.[`${appName}-router-7`]?.middlewares,
		).toContain(maintenanceMiddlewareName(appName, 7));
		expect(config.http?.services?.[maintenanceServiceName(appName, 7)]).toEqual(
			buildMaintenanceService(panelUrl),
		);
		expect(
			config.http?.middlewares?.[maintenanceMiddlewareName(appName, 7)],
		).toEqual(buildMaintenanceMiddleware());
	});

	it("drops the maintenance service when it is turned off again", async () => {
		await manageDomain(app, { ...baseDomain, maintenanceEnabled: true });
		await manageDomain(app, { ...baseDomain, maintenanceEnabled: false });

		const config = readConfig();
		expect(config.http?.routers?.[`${appName}-router-7`]?.service).toBe(
			`${appName}-service-7`,
		);
		expect(
			config.http?.services?.[maintenanceServiceName(appName, 7)],
		).toBeUndefined();
		expect(
			config.http?.middlewares?.[maintenanceMiddlewareName(appName, 7)],
		).toBeUndefined();
	});

	it("removes the maintenance service when the domain is deleted", async () => {
		await manageDomain(app, { ...baseDomain, maintenanceEnabled: true });
		await manageDomain(app, {
			...baseDomain,
			uniqueConfigKey: 8,
			host: "second.example.com",
		});

		await removeDomain(app, 7);

		const config = readConfig();
		expect(
			config.http?.services?.[maintenanceServiceName(appName, 7)],
		).toBeUndefined();
		expect(config.http?.routers?.[`${appName}-router-7`]).toBeUndefined();
	});
});

describe("maintenance page route", () => {
	const run = async (method = "GET") => {
		const headers: Record<string, string> = {};
		const res = {
			statusCode: 0,
			body: "",
			writeHead(status: number, nextHeaders: Record<string, string>) {
				this.statusCode = status;
				Object.assign(headers, nextHeaders);
				return this;
			},
			end(body: string) {
				this.body = body;
			},
		};
		await maintenanceRoute(
			{ method } as never,
			res as unknown as ServerResponse,
		);
		return { status: res.statusCode, headers, body: res.body };
	};

	it("answers 503 with an HTML page", async () => {
		const { status, headers, body } = await run();
		expect(status).toBe(503);
		expect(headers["content-type"]).toBe("text/html; charset=utf-8");
		expect(headers["cache-control"]).toBe("no-store");
		expect(body).toContain("<!doctype html>");
		expect(body).toContain("temporarily unavailable");
	});

	it("answers 503 for a POST to a path the application would have handled", async () => {
		const { status, body } = await run("POST");
		expect(status).toBe(503);
		expect(body).toContain("temporarily unavailable");
	});
});
