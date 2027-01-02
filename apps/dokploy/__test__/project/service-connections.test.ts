import { findServiceConnections } from "@dokploy/server";
import { describe, expect, it } from "vitest";

const db = { id: "db", appName: "shop-db-a1b2c3" };
const app = (config: string) => ({
	id: "app",
	appName: "shop-web-x9y8z7",
	config: [config],
});

describe("findServiceConnections", () => {
	it("links an app to the database in its connection string", () => {
		expect(
			findServiceConnections([
				app("DATABASE_URL=postgresql://u:p@shop-db-a1b2c3:5432/shop"),
				db,
			]),
		).toEqual([{ source: "app", target: "db" }]);
	});

	it("follows shared project and environment variables", () => {
		const shared = { project: "DB=postgresql://u:p@shop-db-a1b2c3:5432/shop" };
		expect(
			findServiceConnections([app("DATABASE_URL=${{project.DB}}"), db], shared),
		).toHaveLength(1);
		expect(findServiceConnections([app("OTHER=1"), db], shared)).toEqual([]);
	});

	it("stays fast on a long text full of references that never close", () => {
		const start = performance.now();
		findServiceConnections([app("${{project.".repeat(50_000)), db]);
		expect(performance.now() - start).toBeLessThan(1000);
	});

	it("links services by public domain, but not by a subdomain of it", () => {
		const api = { id: "api", appName: "api-q1w2e3", domains: ["shop.test"] };
		expect(
			findServiceConnections([app("API_URL=https://shop.test/v1"), api]),
		).toHaveLength(1);
		expect(
			findServiceConnections([app("API_URL=https://cdn.shop.test"), api]),
		).toEqual([]);
	});

	it("tells a domain apart from a longer one that starts with it", () => {
		const api = { id: "api", appName: "api-q1w2e3", domains: ["shop.test"] };
		const links = (config: string) =>
			findServiceConnections([app(config), api]).length;
		expect(links("API_URL=https://shop.test.external.example")).toBe(0);
		expect(links("API_URL=https://shop.test:8443")).toBe(1);
		expect(links("# served from shop.test.")).toBe(1);
	});

	it("does not mistake a longer name for a match", () => {
		expect(
			findServiceConnections([app("HOST=shop-db-a1b2c3-replica"), db]),
		).toEqual([]);
	});

	it("matches the containers of a stack by prefix", () => {
		const stack = { id: "stack", appName: "mail-k3l4m5", isStack: true };
		expect(
			findServiceConnections([app("SMTP=mail-k3l4m5-server-1"), stack]),
		).toHaveLength(1);
	});

	it("ignores a service that names itself", () => {
		expect(findServiceConnections([app("HOST=shop-web-x9y8z7")])).toEqual([]);
	});
});
