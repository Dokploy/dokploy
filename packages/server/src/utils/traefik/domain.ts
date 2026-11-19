import type { Domain } from "@dokploy/server/services/domain";
import type { ApplicationNested } from "../builders";
import {
	buildAccessRuleMatches,
	getAccessRuleRouterName,
} from "./access-rules";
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

const removeAccessRuleRouters = (
	config: FileConfig,
	appName: string,
	uniqueConfigKey: number,
) => {
	if (!config.http?.routers) {
		return;
	}

	const prefix = `${appName}-access-${uniqueConfigKey}-`;

	for (const routerName of Object.keys(config.http.routers)) {
		if (routerName.startsWith(prefix)) {
			delete config.http.routers[routerName];
		}
	}
};

export const manageDomain = (app: ApplicationNested, domain: Domain) =>
	withTraefikConfigLock(app.appName, app.serverId, () =>
		applyDomain(app, domain),
	);

export const removeDomain = (
	application: ApplicationNested,
	uniqueKey: number,
) =>
	withTraefikConfigLock(application.appName, application.serverId, () =>
		deleteDomain(application, uniqueKey),
	);

const applyDomain = async (app: ApplicationNested, domain: Domain) => {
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
	const { matches } = await buildAccessRuleMatches(appName, domain);

	config.http = config.http || { routers: {}, services: {} };
	config.http.routers = config.http.routers || {};
	config.http.services = config.http.services || {};
	removeAccessRuleRouters(config, appName, domain.uniqueConfigKey);

	config.http.routers[routerName] = await createRouterConfig(
		app,
		domain,
		domain.customEntrypoint || "web",
		{
			hasAccessRules: matches.length > 0,
		},
	);

	for (const [index, match] of matches.entries()) {
		const accessRouterName = getAccessRuleRouterName(
			appName,
			domain.uniqueConfigKey,
			domain.customEntrypoint || "web",
			index,
		);
		config.http.routers[accessRouterName] = await createRouterConfig(
			app,
			domain,
			domain.customEntrypoint || "web",
			{
				additionalRule: match.rule,
				additionalMiddlewares: match.middlewares,
				priority: match.priority,
			},
		);
	}

	if (!domain.customEntrypoint && domain.https) {
		config.http.routers[routerNameSecure] = await createRouterConfig(
			app,
			domain,
			"websecure",
			{
				hasAccessRules: matches.length > 0,
			},
		);

		for (const [index, match] of matches.entries()) {
			const accessRouterName = getAccessRuleRouterName(
				appName,
				domain.uniqueConfigKey,
				"websecure",
				index,
			);
			config.http.routers[accessRouterName] = await createRouterConfig(
				app,
				domain,
				"websecure",
				{
					additionalRule: match.rule,
					additionalMiddlewares: match.middlewares,
					priority: match.priority,
				},
			);
		}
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
	removeAccessRuleRouters(config, appName, uniqueKey);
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
	options?: {
		additionalRule?: string;
		additionalMiddlewares?: string[];
		priority?: number;
		hasAccessRules?: boolean;
	},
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
	const punycodeHost = toPunycode(host);
	const baseRule = `Host(\`${punycodeHost}\`)${path !== null && path !== "/" ? ` && PathPrefix(\`${path}\`)` : ""}`;
	const additionalRule = options?.additionalRule?.trim();
	const routerConfig: HttpRouter = {
		rule: additionalRule ? `${baseRule} && (${additionalRule})` : baseRule,
		service: `${appName}-service-${uniqueConfigKey}`,
		middlewares: [],
		entryPoints: [entryPoint],
		...(options?.priority
			? { priority: options.priority }
			: options?.hasAccessRules
				? { priority: 1 }
				: {}),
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

		if (options?.additionalMiddlewares?.length) {
			routerConfig.middlewares?.push(...options.additionalMiddlewares);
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
	}

	return routerConfig;
};
