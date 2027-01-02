import "./env";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
	createDefaultMiddlewares,
	createDefaultServerTraefikConfig,
	createDefaultTraefikConfig,
	getMcpOAuthMetadata,
	getMcpResourceMetadata,
	getPublicWhitelabelingConfig,
	IS_CLOUD,
	IS_DEMO,
	initAgentMetricsJob,
	initCancelDeployments,
	initCronJobs,
	initEnterpriseBackupCronJobs,
	initializeNetwork,
	initSchedules,
	initVolumeBackupsCronJobs,
	listenAgentSocket,
	reloadTraefikDynamicConfig,
	removeLegacyRedis,
	restoreOwnerMemberships,
	sendDokployRestartNotifications,
	setupDirectories,
	startAgentTunnels,
} from "@dokploy/server";
import type { ViteDevServer } from "vite";
import { auditHttpRequest } from "@/server/utils/http-audit";
import { initInactiveAccountsJob } from "@/server/utils/inactive-accounts";
import { initOnboardingEmailJobs } from "@/server/utils/onboarding-emails";
import { setupDockerContainerLogsWebSocketServer } from "@/server/wss/docker-container-logs";
import { setupDockerContainerTerminalWebSocketServer } from "@/server/wss/docker-container-terminal";
import { setupDrawerLogsWebSocketServer } from "@/server/wss/drawer-logs";
import { setupDeploymentLogsWebSocketServer } from "@/server/wss/listen-deployment";
import { setupSandboxExecWebSocketServer } from "@/server/wss/sandbox-exec";
import { setupTerminalWebSocketServer } from "@/server/wss/terminal";
import packageInfo from "../package.json";
import { DEMO_READ_ONLY_MESSAGE } from "../src/lib/demo";
import {
	DOCUMENT_PROPS_ENDPOINT,
	type DocumentProps,
} from "../src/lib/endpoints";
import { sendJson } from "./http";
import { createStartBridge } from "./start-bridge";
import { createStaticHandler } from "./static";

const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const HOST = process.env.HOST || "0.0.0.0";
const isProd = process.env.NODE_ENV === "production";
const isHeadless = process.env.DOKPLOY_HEADLESS === "true";

const SECURITY_HEADERS: Record<string, string> = {
	"X-Frame-Options": "DENY",
	"Content-Security-Policy":
		"frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
	"Permissions-Policy": "camera=(), microphone=(), geolocation=()",
	"X-Permitted-Cross-Domain-Policies": "none",
	"Cross-Origin-Opener-Policy": "same-origin",
	"X-Content-Type-Options": "nosniff",
	"Referrer-Policy": "strict-origin-when-cross-origin",
};

if (isProd && !IS_CLOUD) {
	setupDirectories();
	createDefaultTraefikConfig();
	createDefaultServerTraefikConfig();
	console.log("✅ initialization complete");
}

type ApiRoute = () => Promise<{
	default: (
		req: http.IncomingMessage,
		res: http.ServerResponse,
		param: string,
	) => unknown;
}>;

const staticApiRoutes: Record<string, ApiRoute> = {
	"/api/mcp": () => import("./routes/mcp"),
	"/api/health": () => import("./routes/health"),
	"/api/agent/metrics": () => import("./routes/agent/metrics"),
	"/api/deploy/github": () => import("./routes/deploy/github"),
	"/api/stripe/webhook": () => import("./routes/stripe/webhook"),
	"/api/providers/github/setup": () =>
		import("./routes/providers/github/setup"),
	"/api/providers/github/webhook": () =>
		import("./routes/providers/github/webhook"),
	"/api/providers/gitlab/authorize": () =>
		import("./routes/providers/gitlab/authorize"),
	"/api/providers/gitlab/callback": () =>
		import("./routes/providers/gitlab/callback"),
	"/api/providers/gitea/authorize": () =>
		import("./routes/providers/gitea/authorize"),
	"/api/providers/gitea/callback": () =>
		import("./routes/providers/gitea/callback"),
};

const DEMO_AUTH_REQUESTS = new Set([
	"GET /api/auth/get-session",
	"POST /api/auth/sign-in/email",
	"POST /api/auth/sign-out",
]);

const toSegments = (pathname: string) =>
	pathname.split("/").filter(Boolean).map(decodeURIComponent);

const isBlockedInDemo = (method: string, pathname: string) => {
	const segments = toSegments(pathname);
	const routePath = `/${segments.join("/")}`;
	const [, first] = segments;
	if (first === "auth") {
		return !DEMO_AUTH_REQUESTS.has(`${method} ${routePath}`);
	}
	if (
		first === "trpc" ||
		routePath === "/api/health" ||
		routePath === "/api/agent/metrics"
	) {
		return false;
	}
	return (
		method !== "GET" ||
		["deploy", "stripe", "providers", "connect"].includes(first ?? "")
	);
};

const findApiRoute = (pathname: string): [ApiRoute, string] | null => {
	const segments = toSegments(pathname);
	const [, first, second, third] = segments;
	const staticRoute = staticApiRoutes[`/${segments.join("/")}`];
	if (staticRoute) return [staticRoute, ""];
	if (first === "auth" && segments.length >= 3) {
		return [() => import("./routes/auth"), ""];
	}
	if (first === "trpc" && second && segments.length === 3) {
		return [() => import("./routes/trpc"), second];
	}
	if (
		first === "deploy" &&
		second === "compose" &&
		third &&
		segments.length === 4
	) {
		return [() => import("./routes/deploy/compose"), third];
	}
	if (first === "deploy" && second && segments.length === 3) {
		return [() => import("./routes/deploy/refresh-token"), second];
	}
	if (
		first === "mcp-oauth" &&
		(second === "login" || second === "consent") &&
		segments.length === 3
	) {
		return [() => import("./routes/mcp-oauth"), second];
	}
	if (first === "connect" && second && segments.length === 3) {
		return [() => import("./routes/connect"), second];
	}
	// Everything else under /api is the OpenAPI REST surface.
	if (segments.length >= 2) {
		return [() => import("./routes/openapi"), segments.slice(1).join("/")];
	}
	return null;
};

// RFC 8414 and RFC 9728 put the path after the well-known segment, outside /api.
const oauthMetadataRoutes: Record<string, () => Promise<object | null>> = {
	"/.well-known/oauth-authorization-server/api/auth": getMcpOAuthMetadata,
	"/api/auth/.well-known/oauth-authorization-server": getMcpOAuthMetadata,
	"/.well-known/oauth-protected-resource/api/mcp": getMcpResourceMetadata,
};

const isLoopback = (req: http.IncomingMessage) => {
	const address = req.socket.remoteAddress ?? "";
	return (
		address === "127.0.0.1" ||
		address === "::1" ||
		address === "::ffff:127.0.0.1"
	);
};

type DocumentData = Omit<DocumentProps, "baseUrl">;

declare global {
	// Shared with the whitelabeling router, which clears it when branding changes.
	var __SETTINGS_CACHE: { data: DocumentData; expiresAt: number } | null;
	// Set by server/dev.mjs, which loads this file through Vite.
	var __DOKPLOY_DEV: { server: http.Server; vite: ViteDevServer } | undefined;
}

const getDevServer = () => {
	if (!globalThis.__DOKPLOY_DEV) {
		throw new Error(
			"In development start Dokploy with `pnpm dev` (server/dev.mjs).",
		);
	}
	return globalThis.__DOKPLOY_DEV;
};

// Mirrors _document.getInitialProps, including its 1 minute cache.
const getDocumentProps = async (
	req: http.IncomingMessage,
): Promise<DocumentProps> => {
	const host = req.headers.host || "localhost:3000";
	const protocol = req.headers["x-forwarded-proto"] || "http";
	const baseUrl = `${protocol}://${host}`;

	const cache = globalThis.__SETTINGS_CACHE;
	if (cache && cache.expiresAt > Date.now() && cache.data) {
		return { ...cache.data, baseUrl };
	}

	const data: DocumentData = {
		appName: null,
		appDescription: null,
		ogImageUrl: null,
		faviconHref: null,
		faviconLightHref: null,
		customCss: null,
	};
	try {
		const config = await getPublicWhitelabelingConfig();
		if (config) {
			data.appName = config.appName;
			data.appDescription = config.appDescription;
			data.ogImageUrl = config.ogImageUrl;
			// A raw "<" could close the <style> block; "\3C " is the same character to CSS.
			data.customCss = config.customCss
				? config.customCss.replace(/</g, "\\3C ")
				: null;
			data.faviconHref = config.faviconUrl || null;
			data.faviconLightHref = config.faviconLightUrl || null;
		}
	} catch {}
	globalThis.__SETTINGS_CACHE = { data, expiresAt: Date.now() + 60 * 1000 };
	return { ...data, baseUrl };
};

const handleApi = async (
	req: http.IncomingMessage,
	res: http.ServerResponse,
	url: URL,
) => {
	// SSR requests reach us over loopback; restore the browser-facing host.
	const forwardedHost = req.headers["x-forwarded-host"];
	if (isLoopback(req) && typeof forwardedHost === "string") {
		req.headers.host = forwardedHost;
	}
	if (url.pathname === DOCUMENT_PROPS_ENDPOINT) {
		return sendJson(res, 200, await getDocumentProps(req));
	}
	if (IS_DEMO && isBlockedInDemo(req.method ?? "GET", url.pathname)) {
		return sendJson(res, 403, { message: DEMO_READ_ONLY_MESSAGE });
	}
	const route = findApiRoute(url.pathname);
	if (!route) {
		return sendJson(res, 404, { error: "Not Found" });
	}
	const [load, param] = route;
	await (await load()).default(req, res, param);
};

const createUiHandler = async () => {
	const { appRouter } = await import("@/server/api/root");
	const { createTRPCContext } = await import("@/server/api/trpc");
	const ssrRequest = new AsyncLocalStorage<{
		req: http.IncomingMessage;
		res: http.ServerResponse;
	}>();
	const currentRequest = () => {
		const store = ssrRequest.getStore();
		if (!store) throw new Error("No request is being rendered");
		return store;
	};
	globalThis.__DOKPLOY_SSR_API = {
		router: appRouter,
		createContext: () => createTRPCContext(currentRequest() as never),
		documentProps: () => getDocumentProps(currentRequest().req),
	};
	if (!isProd) {
		const { vite } = getDevServer();
		return (req: http.IncomingMessage, res: http.ServerResponse) =>
			ssrRequest.run({ req, res }, () => vite.middlewares(req, res));
	}
	const clientDir = path.resolve(import.meta.dirname, "../dist/client");
	const serverEntry = path.resolve(
		import.meta.dirname,
		"../dist/server/server.js",
	);
	const serveStatic = createStaticHandler(clientDir);
	const entry = await import(
		/* @vite-ignore */ pathToFileURL(serverEntry).href
	);
	const bridge = createStartBridge(entry.default);
	return async (
		req: http.IncomingMessage,
		res: http.ServerResponse,
		url: URL,
	) => {
		const filePath = path.join(clientDir, decodeURIComponent(url.pathname));
		if (
			url.pathname !== "/" &&
			filePath.startsWith(clientDir) &&
			fs.existsSync(filePath) &&
			fs.statSync(filePath).isFile()
		) {
			serveStatic(req, res, url);
			return;
		}
		await ssrRequest.run({ req, res }, () => bridge(req, res));
	};
};

const main = async () => {
	console.log("Running DokployVersion: ", packageInfo.version);
	let handleUi: Awaited<ReturnType<typeof createUiHandler>>;

	const server = isProd ? http.createServer() : getDevServer().server;
	server.on(
		"request",
		async (req: http.IncomingMessage, res: http.ServerResponse) => {
			auditHttpRequest(req, res);
			for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
				res.setHeader(key, value);
			}
			try {
				const url = new URL(req.url ?? "/", "http://localhost");
				const getMetadata = oauthMetadataRoutes[url.pathname];
				if (getMetadata) {
					const metadata = await getMetadata();
					sendJson(
						res,
						metadata ? 200 : 404,
						metadata ?? { error: "Not Found" },
					);
					return;
				}
				if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
					await handleApi(req, res, url);
					return;
				}
				await handleUi(req, res, url);
			} catch (error) {
				console.error("Request error", error);
				if (!res.headersSent) {
					res.writeHead(500, { "content-type": "text/plain" });
				}
				res.end("Internal Server Error");
			}
		},
	);

	setupDrawerLogsWebSocketServer(server);
	setupDeploymentLogsWebSocketServer(server);
	setupDockerContainerLogsWebSocketServer(server);
	setupDockerContainerTerminalWebSocketServer(server);
	setupTerminalWebSocketServer(server);
	setupSandboxExecWebSocketServer(server);
	handleUi = isHeadless
		? (_req: http.IncomingMessage, res: http.ServerResponse) =>
				sendJson(res, 404, {
					error: "Not Found",
					message: "Dokploy is running headless: only /api is served.",
				})
		: await createUiHandler();

	server.on("error", (error) => {
		console.error("Dokploy server error", error);
		process.exit(1);
	});
	if (isProd && !IS_CLOUD) {
		await initCancelDeployments();
		await restoreOwnerMemberships().catch((error) =>
			console.error("Could not restore organization owners", error),
		);
	}
	server.listen(PORT, HOST);
	console.log(`Server Started on: http://${HOST}:${PORT}`);

	if (!IS_CLOUD) {
		const handleAgent: http.RequestListener = async (req, res) => {
			if (req.url !== "/api/agent/metrics") {
				return sendJson(res, 404, { error: "Not Found" });
			}
			try {
				const { default: handler } = await import("./routes/agent/metrics");
				await handler(req, res);
			} catch (error) {
				console.error("Agent report error", error);
				if (!res.headersSent) {
					res.writeHead(500, { "content-type": "text/plain" });
				}
				res.end("Internal Server Error");
			}
		};
		startAgentTunnels(handleAgent);
		if (isProd) listenAgentSocket(handleAgent);
	}

	if (isProd && !IS_CLOUD) {
		createDefaultMiddlewares();
		await initializeNetwork();
		await removeLegacyRedis();
		reloadTraefikDynamicConfig();
		await initCronJobs();
		await initSchedules();
		await initVolumeBackupsCronJobs();
		await sendDokployRestartNotifications();
	}
	await initEnterpriseBackupCronJobs();
	initAgentMetricsJob();
	if (IS_CLOUD) {
		initOnboardingEmailJobs();
		initInactiveAccountsJob();
		const { initCloudServerCrons } = await import(
			"@/server/utils/cloud-server-billing"
		);
		initCloudServerCrons();
	}
	if (!IS_CLOUD) {
		console.log("Starting Deployment Worker");
		const { startDeploymentWorker } = await import(
			"@/server/queues/queueSetup"
		);
		await startDeploymentWorker();
	}
};

process.on("unhandledRejection", (reason) => {
	console.error("Unhandled rejection", reason);
});

process.on("uncaughtException", (error) => {
	console.error("Uncaught exception", error);
});

main().catch((error) => {
	console.error("Failed to start the Dokploy server", error);
	process.exit(1);
});
