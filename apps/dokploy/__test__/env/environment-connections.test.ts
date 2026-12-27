import { findServiceConnections } from "@dokploy/server/services/environment-connections";
import { describe, expect, it } from "vitest";

const service = (
	id: string,
	env: string | null = null,
	hosts = [`${id}-x1y2z3`],
	domains: string[] = [],
) => ({ id, hosts, domains, envs: [env] });

describe("findServiceConnections", () => {
	it("links each service to the ones its variables point to", () => {
		const connections = findServiceConnections([
			service("web", "API_URL=http://api-x1y2z3:3000", ["web-x1y2z3"]),
			service(
				"api",
				"DATABASE_URL=postgres://user:secret@db-x1y2z3:5432/orders\nREDIS_HOST=cache-x1y2z3",
			),
			service("worker", "REDIS_URL=redis://tasks.cache-x1y2z3:6379"),
			service("db"),
			service("cache"),
		]);

		expect(connections).toEqual([
			{ from: "web", to: "api", keys: ["API_URL"] },
			{ from: "api", to: "db", keys: ["DATABASE_URL"] },
			{ from: "api", to: "cache", keys: ["REDIS_HOST"] },
			{ from: "worker", to: "cache", keys: ["REDIS_URL"] },
		]);
	});

	it("never returns a variable's value", () => {
		const connections = findServiceConnections([
			service("api", "DATABASE_URL=postgres://user:secret@db-x1y2z3/orders"),
			service("db"),
		]);

		expect(JSON.stringify(connections)).not.toContain("secret");
	});

	it("groups the variables that point to the same service", () => {
		expect(
			findServiceConnections([
				service("api", "DB_HOST=db-x1y2z3\nDB_REPLICA=db-x1y2z3:5433"),
				service("db"),
			]),
		).toEqual([{ from: "api", to: "db", keys: ["DB_HOST", "DB_REPLICA"] }]);
	});

	it.each([
		"http://api-x1y2z3-v2:3000",
		"http://my-api-x1y2z3:3000",
		"https://api-x1y2z3.example.com",
		"https://example.api-x1y2z3",
		"https://example.com/api-x1y2z3/v1",
	])("ignores %s, which only contains the host", (value) => {
		expect(
			findServiceConnections([service("web", `URL=${value}`), service("api")]),
		).toEqual([]);
	});

	it("ignores a service that points to itself and commented variables", () => {
		expect(
			findServiceConnections([
				service("api", "SELF=http://api-x1y2z3\n# OLD=db-x1y2z3"),
				service("db"),
			]),
		).toEqual([]);
	});

	it("resolves project, environment and service references", () => {
		expect(
			findServiceConnections(
				[
					service(
						"api",
						"A=${{project.DB}}\nB=redis://${{environment.CACHE}}\nHOST=queue-x1y2z3\nC=amqp://${{HOST}}",
					),
					service("db"),
					service("cache"),
					service("queue"),
				],
				{ project: "DB=db-x1y2z3", environment: "CACHE=cache-x1y2z3" },
			),
		).toEqual([
			{ from: "api", to: "db", keys: ["A"] },
			{ from: "api", to: "cache", keys: ["B"] },
			{ from: "api", to: "queue", keys: ["HOST", "C"] },
		]);
	});

	it("keeps the other connections when a reference is unknown", () => {
		expect(
			findServiceConnections([
				service(
					"api",
					"BAD=${{project.MISSING}}\nVAULT=${{vault.prod.KEY}}\nDB=db-x1y2z3",
				),
				service("db"),
			]),
		).toEqual([{ from: "api", to: "db", keys: ["DB"] }]);
	});

	it("finds internal hosts only on the same server, and domains on any", () => {
		const env = "DB=postgres://db-x1y2z3:5432/app\nAPI=https://api.acme.com";
		const web = { ...service("web", env), serverId: "one" };
		const db = service("db");
		const api = service("api", null, undefined, ["api.acme.com"]);
		const targetsOn = (serverId: string | null) =>
			findServiceConnections([
				web,
				{ ...db, serverId },
				{ ...api, serverId },
			]).map(({ to }) => to);

		expect(targetsOn("one")).toEqual(["db", "api"]);
		expect(targetsOn("two")).toEqual(["api"]);
		expect(targetsOn(null)).toEqual(["api"]);
	});

	it("matches domains, but not one shared by several services", () => {
		expect(
			findServiceConnections([
				service("web", "API=https://api.acme.com/v1\nSITE=https://acme.com"),
				service("api", null, undefined, ["api.acme.com", "acme.com"]),
				service("docs", null, undefined, ["acme.com"]),
			]),
		).toEqual([{ from: "web", to: "api", keys: ["API"] }]);
	});

	it.each([
		"db-x1y2z3",
		"DB-X1Y2Z3:5432",
		"postgres://orders:pa/ss#word@db-x1y2z3:5432/orders",
		"jdbc:postgresql://db-x1y2z3:5432/orders",
		"orders:password@tcp(db-x1y2z3:3306)/orders",
		"orders/password@db-x1y2z3:1521/orders",
		"host=db-x1y2z3 port=5432 user=orders",
		"Server=db-x1y2z3;Port=5432;Database=orders",
		"-Xmx1g -Dspring.datasource.url=jdbc:postgresql://db-x1y2z3:5432/orders",
		"-Dredis.host=db-x1y2z3",
		"--redis-url=redis://db-x1y2z3:6379",
		"mongodb://user:password@other:27017,db-x1y2z3:27017/orders",
		'{"url":"redis://db-x1y2z3:6379"}',
	])("finds the host in %s", (value) => {
		expect(
			findServiceConnections([service("api", `DB='${value}'`), service("db")]),
		).toEqual([{ from: "api", to: "db", keys: ["DB"] }]);
	});

	it.each([
		"EMAIL_FROM=noreply@acme.com",
		"EMAIL_FROM=Acme <noreply@acme.com>",
		"CORS_ORIGIN=https://acme.com",
		"ALLOWED_HOSTS=acme.com",
		"URL=https://example.com/reset@web-x1y2z3",
		"URL=https://example.com:8080/reset@web-x1y2z3",
		"URL=https://user:secret@example.com/reset@web-x1y2z3",
	])("does not take %s for a dependency", (variable) => {
		expect(
			findServiceConnections([
				service("api", variable),
				service("web", null, undefined, ["acme.com"]),
			]),
		).toEqual([]);
	});
});
