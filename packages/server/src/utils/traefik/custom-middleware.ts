import type { Middleware } from "@dokploy/server/services/middleware";
import type { FileConfig, HttpMiddleware } from "./file-types";

export const customMiddlewareName = (
	appName: string,
	uniqueConfigKey: number,
) => `custom-${appName}-${uniqueConfigKey}`;

// Definitions live in the app's own file so a bad config only breaks this app,
// never the shared middlewares.yml.
export const applyCustomMiddlewares = (
	config: FileConfig,
	appName: string,
	list: Middleware[],
) => {
	const prefix = `custom-${appName}-`;
	config.http = config.http || {};
	const definitions = config.http.middlewares || {};

	for (const name of Object.keys(definitions)) {
		if (name.startsWith(prefix)) delete definitions[name];
	}

	const names: string[] = [];
	for (const middleware of list) {
		const name = customMiddlewareName(appName, middleware.uniqueConfigKey);
		definitions[name] = {
			[middleware.type]: middleware.config,
		} as HttpMiddleware;
		names.push(name);
	}

	if (Object.keys(definitions).length > 0) {
		config.http.middlewares = definitions;
	} else {
		delete config.http.middlewares;
	}

	for (const router of Object.values(config.http.routers || {})) {
		const current = router.middlewares || [];
		// The plain-http router of an https domain only redirects to https.
		if (current.includes("redirect-to-https")) continue;
		router.middlewares = [
			...current.filter((name) => !name.startsWith(prefix)),
			...names,
		];
	}
};
