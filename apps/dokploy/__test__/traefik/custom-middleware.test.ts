import type { FileConfig } from "@dokploy/server";
import { applyCustomMiddlewares } from "@dokploy/server";
import type { Middleware } from "@dokploy/server/services/middleware";
import { describe, expect, it } from "vitest";

const middleware = (
	uniqueConfigKey: number,
	type: Middleware["type"],
	config: Record<string, unknown>,
) =>
	({
		middlewareId: `m${uniqueConfigKey}`,
		name: "test",
		type,
		config,
		uniqueConfigKey,
		createdAt: "",
		applicationId: "app",
	}) as Middleware;

const baseConfig = (): FileConfig => ({
	http: {
		routers: {
			"app-router-1": {
				rule: "Host(`a.com`)",
				service: "app-service-1",
				middlewares: ["redirect-to-https"],
			},
			"app-router-websecure-1": {
				rule: "Host(`a.com`)",
				service: "app-service-1",
				middlewares: ["redirect-app-1"],
			},
		},
		services: {},
	},
});

describe("applyCustomMiddlewares", () => {
	it("defines the middlewares and attaches them to non-redirect routers", () => {
		const config = baseConfig();
		applyCustomMiddlewares(config, "app", [
			middleware(5, "rateLimit", { average: 10 }),
		]);

		expect(config.http?.middlewares?.["custom-app-5"]).toEqual({
			rateLimit: { average: 10 },
		});
		expect(
			config.http?.routers?.["app-router-websecure-1"]?.middlewares,
		).toEqual(["redirect-app-1", "custom-app-5"]);
		expect(config.http?.routers?.["app-router-1"]?.middlewares).toEqual([
			"redirect-to-https",
		]);
	});

	it("removes middlewares that no longer exist", () => {
		const config = baseConfig();
		applyCustomMiddlewares(config, "app", [
			middleware(5, "rateLimit", { average: 10 }),
		]);
		applyCustomMiddlewares(config, "app", []);

		expect(config.http?.middlewares).toBeUndefined();
		expect(
			config.http?.routers?.["app-router-websecure-1"]?.middlewares,
		).toEqual(["redirect-app-1"]);
	});
});
