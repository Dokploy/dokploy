import { findServiceConnections } from "@dokploy/server/services/environment-connections";
import {
	createBudget,
	interpolateCompose,
	readComposeVariables,
} from "@dokploy/server/utils/docker/compose/connections";
import { describe, expect, it } from "vitest";

const stack = (composeFile: string, overrides = {}) => ({
	id: "stack",
	hosts: [],
	envs: [null] as (string | null)[],
	compose: {
		appName: "stack-x1y2z3",
		sourceType: "raw",
		composeType: "docker-compose",
		composeFile,
		randomize: false,
		suffix: "",
		isolatedDeployment: false,
		serviceNetworks: [],
		domains: [],
		...overrides,
	},
});

const service = (id: string, env: string | null = null) => ({
	id,
	hosts: [`${id}-x1y2z3`],
	envs: [env],
});

describe("variables of a compose file", () => {
	it("are read as a map or a list", () => {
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
				stack(composeFile),
				service("db"),
				service("cache"),
			]),
		).toEqual([
			{ from: "stack", to: "db", keys: ["DB_HOST"] },
			{ from: "stack", to: "cache", keys: ["REDIS_URL"] },
		]);
	});

	it("follow anchors", () => {
		const composeFile = `
x-shared: &shared
  DB_HOST: db-x1y2z3
services:
  one:
    environment:
      <<: *shared
`;
		expect(findServiceConnections([stack(composeFile), service("db")])).toEqual(
			[{ from: "stack", to: "db", keys: ["DB_HOST"] }],
		);
	});

	it.each(["services: [", "just text", "", "services:\n  one:"])(
		"survive the file %j",
		(composeFile) => {
			expect(
				findServiceConnections([stack(composeFile), service("db")]),
			).toEqual([]);
		},
	);

	it.each([
		["postgres://${DB_HOST:-db-x1y2z3}:5432/app", null, ["db"]],
		["postgres://${DB_HOST:-db-x1y2z3}:5432/app", "DB_HOST=", ["db"]],
		["postgres://${DB_HOST-db-x1y2z3}:5432/app", "DB_HOST=", []],
		["postgres://${DB_HOST:-db-x1y2z3}:5432/app", "DB_HOST=example.com", []],
		["postgres://${A:-${B:-db-x1y2z3}}:5432/app", null, ["db"]],
		["postgres://${A:-${B:-db-x1y2z3}}:5432/app", "B=example.com", []],
		["postgres://${A:+db-x1y2z3}:5432/app", null, []],
		["postgres://$${A}@db-x1y2z3:5432/app", null, ["db"]],
	])("resolve %s with %s", (value, env, expected) => {
		const composeFile = JSON.stringify({
			services: { one: { environment: { URL: value } } },
		});
		const connections = findServiceConnections([
			{ ...stack(composeFile), envs: [env] },
			service("db"),
		]);
		expect(connections.map(({ to }) => to)).toEqual(expected);
	});

	it("follow variables that use earlier ones", () => {
		const composeFile = JSON.stringify({
			services: { one: { environment: { URL: "http://${C}:80" } } },
		});
		const env = "A=db-x1y2z3\nB=${A}\nC=${B}";
		expect(
			findServiceConnections([
				{ ...stack(composeFile), envs: [env] },
				service("db"),
			]),
		).toEqual([{ from: "stack", to: "db", keys: ["A", "B", "C", "URL"] }]);
	});

	it("stay small when a value repeats itself or others", () => {
		const many = "${A}".repeat(50);
		expect(interpolateCompose(many, { A: many }).length).toBeLessThan(10_000);

		const env: Record<string, string> = { V0: "x".repeat(50) };
		for (let i = 1; i < 100; i++) {
			env[`V${i}`] = interpolateCompose(`\${V${i - 1}}`.repeat(50), env);
		}
		expect(
			Math.max(...Object.values(env).map((value) => value.length)),
		).toBeLessThan(10_000);
	});

	it("share one limit across the services of a file", () => {
		const long = "x".repeat(8000);
		const composeFile = `
x-env: &env
${Array.from({ length: 200 }, (_, i) => `  V${i}: "$LONG"`).join("\n")}
services:
${Array.from({ length: 900 }, (_, i) => `  s${i}: {environment: *env}`).join("\n")}
`;
		const variables = readComposeVariables(
			stack(composeFile).compose,
			{ LONG: long },
			createBudget(),
		);
		expect(variables.length).toBe(5000);
		expect(variables.reduce((sum, [, value]) => sum + value.length, 0)).toBe(
			124 * long.length,
		);
	});

	it("name both the variable and the one that uses it", () => {
		const composeFile = JSON.stringify({
			services: { one: { environment: { URL: "http://$HOST:80" } } },
		});
		expect(
			findServiceConnections([
				{ ...stack(composeFile), envs: ["HOST=db-x1y2z3"] },
				service("db"),
			]),
		).toEqual([{ from: "stack", to: "db", keys: ["HOST", "URL"] }]);
	});
});

describe("services of a compose as targets", () => {
	const joined = `
services:
  backend:
    container_name: my-backend
    networks:
      dokploy-network:
        aliases: [api-alias]
  redis:
    networks: [dokploy-network]
  private:
    image: postgres
networks:
  dokploy-network:
    external: true
`;
	const finds = (env: string, target = stack(joined)) =>
		findServiceConnections([service("web", env), target]).length > 0;

	it.each([
		"API=http://backend:3000",
		"API=http://api-alias:3000",
		"API=http://my-backend:3000",
		"API=http://stack-x1y2z3-backend-1:3000",
		"REDIS_HOST=redis",
		"CACHE=redis:6379",
	])("finds %s", (env) => {
		expect(finds(env)).toBe(true);
	});

	it.each([
		"CACHE_DRIVER=redis",
		"IMAGE=redis:7",
		"DB=postgres://private:5432/app",
		"DB=postgres://stack-x1y2z3-private-1:5432/app",
	])("ignores %s", (env) => {
		expect(finds(env)).toBe(false);
	});

	it("follows the domains and network settings", () => {
		const env = "DB=postgres://private:5432/app";
		const domains = [{ serviceName: "private" }];
		const attach = [{ serviceName: "private", attachDokployNetwork: true }];
		const detach = [{ serviceName: "private", detachDokployNetwork: true }];
		const find = (overrides: object) => finds(env, stack(joined, overrides));

		expect(find({ domains })).toBe(true);
		expect(find({ serviceNetworks: attach })).toBe(true);
		expect(find({ domains, serviceNetworks: detach })).toBe(false);
		expect(find({ domains, isolatedDeployment: true })).toBe(false);
	});

	it("uses the domains of a compose from Git, whose file it can't read", () => {
		const target = stack("", {
			sourceType: "github",
			composeType: "stack",
			domains: [{ serviceName: "backend" }],
		});
		expect(finds("API=http://backend:3000", target)).toBe(true);
		expect(finds("API=http://stack-x1y2z3_backend:3000", target)).toBe(true);
	});

	it("adds the suffix of a randomized compose", () => {
		const target = stack(joined, { randomize: true, suffix: "abc" });
		expect(finds("API=http://backend-abc:3000", target)).toBe(true);
		expect(finds("API=http://backend:3000", target)).toBe(false);
	});

	it("leaves out a name that two composes share", () => {
		expect(
			findServiceConnections([
				service("web", "API=http://backend:3000"),
				stack(joined),
				{ ...stack(joined, { appName: "other-x1" }), id: "other" },
			]),
		).toEqual([]);
	});

	it("does not take a compose's own service for another with the same name", () => {
		const own = stack(
			"services: {one: {environment: {R: 'redis://Redis:6379'}}, redis: {}}",
			{ appName: "own-x1" },
		);
		const fromGit = {
			...stack("", { sourceType: "git", appName: "git-x1" }),
			id: "git",
			envs: ["R=redis://redis:6379"],
		};
		expect(
			findServiceConnections([{ ...own, id: "own" }, fromGit, stack(joined)]),
		).toEqual([]);
	});
});
