import { findServiceConnections } from "@dokploy/server/services/environment-connections";
import { describe, expect, it } from "vitest";

const service = (
	id: string,
	env: string | null = null,
	hosts = [`${id}-x1y2z3`],
) => ({ id, hosts, envs: [env] });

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

	it("matches domains, but not one shared by several services", () => {
		expect(
			findServiceConnections([
				service("web", "API=https://api.acme.com/v1\nSITE=https://acme.com"),
				service("api", null, ["api-x1y2z3", "api.acme.com", "acme.com"]),
				service("docs", null, ["docs-x1y2z3", "acme.com"]),
			]),
		).toEqual([{ from: "web", to: "api", keys: ["API"] }]);
	});

	it("reads the variables of a compose file, as a map or a list", () => {
		const composeFile = `
services:
  one:
    environment:
      DB_HOST: db-x1y2z3
      EMPTY:
  two:
    environment:
      - REDIS_URL=redis://cache-x1y2z3:6379/0?a=b
      - FROM_SHELL
  three:
    image: nginx
`;
		expect(
			findServiceConnections([
				{ id: "stack", hosts: [], envs: [null], composeFile },
				service("db"),
				service("cache"),
			]),
		).toEqual([
			{ from: "stack", to: "db", keys: ["DB_HOST"] },
			{ from: "stack", to: "cache", keys: ["REDIS_URL"] },
		]);
	});

	it.each(["services: [", "just text", "", "services:\n  one:"])(
		"survives the compose file %j",
		(composeFile) => {
			expect(
				findServiceConnections([
					{ id: "stack", hosts: [], envs: [null], composeFile },
					service("db"),
				]),
			).toEqual([]);
		},
	);
});
