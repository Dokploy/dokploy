import type { Domain } from "@dokploy/server/services/domain";
import type { ApplicationNested } from "../builders";
import {
	createServiceConfig,
	loadOrCreateConfig,
	loadOrCreateConfigRemote,
	removeTraefikConfig,
	removeTraefikConfigRemote,
	withTraefikConfigLock,
	writeTraefikConfig,
	writeTraefikConfigRemote,
} from "./application";
import type { FileConfig, HttpRouter } from "./file-types";
import {
	createForwardAuthMiddleware,
	forwardAuthMiddlewareName,
	removeForwardAuthMiddleware,
} from "./forward-auth";
import { createPathMiddlewares, removePathMiddlewares } from "./middleware";

export const manageDomain = (
	app: ApplicationNested,
	domain: Domain,
	sourceAppName?: string,
) =>
	withTraefikConfigLock(app.appName, app.serverId, () =>
		applyDomain(app, domain, sourceAppName),
	);

export const removeDomain = (
	application: ApplicationNested,
	uniqueKey: number,
) =>
	withTraefikConfigLock(application.appName, application.serverId, () =>
		deleteDomain(application, uniqueKey),
	);

const resolveSourceAppName = (appName: string, sourceAppName?: string) => {
	const candidate =
		sourceAppName ?? appName.replace(/^preview-(.+)-[^-]+$/, "$1");
	return candidate && candidate !== appName ? candidate : null;
};

export const extractInheritedWebsecureDefaults = (
	sourceConfig?: FileConfig | null,
): { fileMiddlewares: string[]; tlsOptions?: string } => {
	const routers = sourceConfig?.http?.routers;
	if (!routers) {
		return { fileMiddlewares: [] };
	}

	const fileMiddlewares = new Set<string>();
	let tlsOptions: string | undefined;

	for (const router of Object.values(routers)) {
		if (!router?.entryPoints?.includes("websecure")) {
			continue;
		}
		for (const middleware of router.middlewares ?? []) {
			if (
				middleware.endsWith("@file") &&
				middleware !== "redirect-to-https@file"
			) {
				fileMiddlewares.add(middleware);
			}
		}
		if (
			!tlsOptions &&
			typeof router.tls?.options === "string" &&
			router.tls.options.trim().length > 0
		) {
			tlsOptions = router.tls.options.trim();
		}
	}

	return {
		fileMiddlewares: [...fileMiddlewares],
		tlsOptions,
	};
};

const applyDomain = async (
	app: ApplicationNested,
	domain: Domain,
	sourceAppName?: string,
) => {
	const { appName } = app;

	// A disabled domain keeps its configuration in the database but must never
	// expose a traefik router. Guarding here covers every caller (create, update,
	// forward-auth, toggle) so a disabled domain can't be revived from any path.
	if (!domain.enabled) {
		await deleteDomain(app, domain.uniqueConfigKey);
		return;
	}

	let config: FileConfig;

	if (app.serverId) {
		config = await loadOrCreateConfigRemote(app.serverId, appName);
	} else {
		config = loadOrCreateConfig(appName);
	}
	const serviceName = `${appName}-service-${domain.uniqueConfigKey}`;
	const routerName = `${appName}-router-${domain.uniqueConfigKey}`;
	const routerNameSecure = `${appName}-router-websecure-${domain.uniqueConfigKey}`;

	config.http = config.http || { routers: {}, services: {} };
	config.http.routers = config.http.routers || {};
	config.http.services = config.http.services || {};

	config.http.routers[routerName] = await createRouterConfig(
		app,
		domain,
		domain.customEntrypoint || "web",
	);

	if (!domain.customEntrypoint && domain.https) {
		let sourceConfig: FileConfig | undefined;
		if (domain.domainType === "preview") {
			const parentAppName = resolveSourceAppName(appName, sourceAppName);
			if (parentAppName) {
				sourceConfig = app.serverId
					? await loadOrCreateConfigRemote(app.serverId, parentAppName)
					: loadOrCreateConfig(parentAppName);
			}
		}
		config.http.routers[routerNameSecure] = await createRouterConfig(
			app,
			domain,
			"websecure",
			sourceConfig,
		);
	} else {
		delete config.http.routers[routerNameSecure];
	}

	config.http.services[serviceName] = createServiceConfig(appName, domain);

	await createPathMiddlewares(app, domain);
	await createForwardAuthMiddleware(app, domain);

	if (app.serverId) {
		await writeTraefikConfigRemote(config, appName, app.serverId);
	} else {
		writeTraefikConfig(config, appName);
	}
};

const deleteDomain = async (
	application: ApplicationNested,
	uniqueKey: number,
) => {
	const { appName, serverId } = application;
	let config: FileConfig;

	if (serverId) {
		config = await loadOrCreateConfigRemote(serverId, appName);
	} else {
		config = loadOrCreateConfig(appName);
	}

	const routerKey = `${appName}-router-${uniqueKey}`;
	const routerSecureKey = `${appName}-router-websecure-${uniqueKey}`;

	const serviceKey = `${appName}-service-${uniqueKey}`;
	if (config.http?.routers?.[routerKey]) {
		delete config.http.routers[routerKey];
	}
	if (config.http?.routers?.[routerSecureKey]) {
		delete config.http.routers[routerSecureKey];
	}
	if (config.http?.services?.[serviceKey]) {
		delete config.http.services[serviceKey];
	}

	await removePathMiddlewares(application, uniqueKey);
	await removeForwardAuthMiddleware(application, uniqueKey);

	// verify if is the last router if so we delete the router
	if (
		config?.http?.routers &&
		Object.keys(config?.http?.routers).length === 0
	) {
		if (serverId) {
			await removeTraefikConfigRemote(appName, serverId);
		} else {
			await removeTraefikConfig(appName);
		}
	} else {
		if (serverId) {
			await writeTraefikConfigRemote(config, appName, serverId);
		} else {
			writeTraefikConfig(config, appName);
		}
	}
};

/**
 * Converts an internationalized domain name (IDN) to ASCII punycode format.
 * Traefik requires domain names in ASCII format, so non-ASCII characters
 * must be converted (e.g., "тест.рф" → "xn--e1aybc.xn--p1ai").
 */
export const toPunycode = (host: string): string => {
	try {
		return new URL(`http://${host}`).hostname;
	} catch {
		// If URL parsing fails, return the original host
		return host;
	}
};

export const createRouterConfig = async (
	app: ApplicationNested,
	domain: Domain,
	entryPoint: string,
	sourceConfig?: FileConfig,
) => {
	const { appName, redirects, security } = app;
	const { certificateType } = domain;

	const {
		host,
		path,
		https,
		uniqueConfigKey,
		internalPath,
		stripPath,
		customEntrypoint,
	} = domain;
	const inherited =
		domain.domainType === "preview" && entryPoint === "websecure"
			? extractInheritedWebsecureDefaults(sourceConfig)
			: undefined;
	const punycodeHost = toPunycode(host);
	const routerConfig: HttpRouter = {
		rule: `Host(\`${punycodeHost}\`)${path !== null && path !== "/" ? ` && PathPrefix(\`${path}\`)` : ""}`,
		service: `${appName}-service-${uniqueConfigKey}`,
		middlewares: [],
		entryPoints: [entryPoint],
	};

	const isRedirectRouter = entryPoint === "web" && https && !customEntrypoint;

	// Web router with HTTPS only needs redirect — all other middlewares
	// run on the websecure router where the request actually lands.
	if (isRedirectRouter) {
		routerConfig.middlewares?.push("redirect-to-https");
	} else {
		// Add path rewriting middleware if needed
		// stripPrefix must come before addPrefix so Traefik strips the
		// public path first, then prepends the internal path.
		if (stripPath && path && path !== "/") {
			const stripMiddleware = `stripprefix-${appName}-${uniqueConfigKey}`;
			routerConfig.middlewares?.push(stripMiddleware);
		}

		if (internalPath && internalPath !== "/" && internalPath !== path) {
			const pathMiddleware = `addprefix-${appName}-${uniqueConfigKey}`;
			routerConfig.middlewares?.push(pathMiddleware);
		}

		// redirects - skip for preview deployments as wildcard subdomains
		// should not inherit parent redirect rules (e.g., www-redirect)
		if (domain.domainType !== "preview") {
			for (const redirect of redirects) {
				const middlewareName = `redirect-${appName}-${redirect.uniqueConfigKey}`;
				routerConfig.middlewares?.push(middlewareName);
			}
		}

		// security
		if (security.length > 0) {
			let middlewareName = `auth-${appName}`;
			if (domain.domainType === "preview") {
				middlewareName = `auth-${appName.replace(
					/^preview-(.+)-[^-]+$/,
					"$1",
				)}`;
			}
			routerConfig.middlewares?.push(middlewareName);
		}

		// Enterprise SSO forward-auth gate. Placed before custom middlewares so
		// authentication runs first. No-op unless the domain links a provider.
		// The -errors middleware must come first so a 401 from the auth check is
		// rewritten to a 302 redirect to the login page.
		if (domain.forwardAuthEnabled) {
			const name = forwardAuthMiddlewareName(appName, uniqueConfigKey);
			routerConfig.middlewares?.push(`${name}-errors`);
			routerConfig.middlewares?.push(name);
		}

		// Inherit source app @file middlewares before domain-specific middlewares
		// so edge constraints still run first; skip any already listed explicitly.
		if (inherited && inherited.fileMiddlewares.length > 0) {
			const explicit = new Set(domain.middlewares ?? []);
			for (const middleware of inherited.fileMiddlewares) {
				if (
					!explicit.has(middleware) &&
					!routerConfig.middlewares?.includes(middleware)
				) {
					routerConfig.middlewares?.push(middleware);
				}
			}
		}

		// custom middlewares from domain
		if (domain.middlewares && domain.middlewares.length > 0) {
			routerConfig.middlewares?.push(...domain.middlewares);
		}
	}

	if (entryPoint === "websecure" || (customEntrypoint && https)) {
		if (certificateType === "letsencrypt") {
			routerConfig.tls = { certResolver: "letsencrypt" };
		} else if (certificateType === "custom" && domain.customCertResolver) {
			routerConfig.tls = { certResolver: domain.customCertResolver };
		} else if (certificateType === "none") {
			routerConfig.tls = undefined;
		}

		if (inherited?.tlsOptions && !routerConfig.tls?.options) {
			routerConfig.tls = {
				...routerConfig.tls,
				options: inherited.tlsOptions,
			};
		}
	}

	return routerConfig;
};
