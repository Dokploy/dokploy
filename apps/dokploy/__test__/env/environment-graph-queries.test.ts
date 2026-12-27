import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findEnvironment: vi.fn(),
	listNodes: vi.fn(),
	listTasks: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			environments: { findFirst: mocks.findEnvironment },
			network: { findMany: vi.fn(async () => []) },
		},
	},
}));

vi.mock("@dokploy/server/utils/servers/remote-docker", () => ({
	getRemoteDocker: vi.fn(async () => ({
		listNodes: mocks.listNodes,
		listTasks: mocks.listTasks,
	})),
}));

const { findEnvironmentConnections } = await import(
	"@dokploy/server/services/environment-connections"
);
const { findEnvironmentReplicas } = await import(
	"@dokploy/server/services/high-availability"
);

const application = (id: string, overrides = {}) => ({
	applicationId: id,
	appName: `${id}-x1`,
	env: null,
	buildArgs: null,
	domains: [],
	serverId: null,
	replicas: 1,
	modeSwarm: null,
	networkSwarm: null,
	networkIds: [],
	detachDokployNetwork: false,
	...overrides,
});

const domain = (host: string, enabled = true) => ({ host, enabled });

const setEnvironment = (overrides = {}) =>
	mocks.findEnvironment.mockResolvedValue({
		env: "",
		project: { env: "" },
		applications: [],
		compose: [],
		postgres: [],
		mysql: [],
		mariadb: [],
		mongo: [],
		redis: [],
		libsql: [],
		...overrides,
	});

beforeEach(() => vi.clearAllMocks());

describe("findEnvironmentConnections", () => {
	const find = (canAccess = (_id: string) => true, includeDomains = true) =>
		findEnvironmentConnections("env-1", { canAccess, includeDomains });

	it("reads env, build args and every type of database", async () => {
		const databases = {
			postgres: "postgresId",
			mysql: "mysqlId",
			mariadb: "mariadbId",
			mongo: "mongoId",
			redis: "redisId",
			libsql: "libsqlId",
		};
		setEnvironment({
			applications: [
				application("web", { buildArgs: "PUBLIC_API=http://api-x1" }),
				application("api", {
					env: Object.keys(databases)
						.map((type) => `${type}=${type}-x1`)
						.join("\n"),
				}),
			],
			...Object.fromEntries(
				Object.entries(databases).map(([type, idKey]) => [
					type,
					[{ [idKey]: type, appName: `${type}-x1`, env: null }],
				]),
			),
		});

		expect(await find()).toEqual([
			{ from: "web", to: "api", keys: ["PUBLIC_API"] },
			...Object.keys(databases).map((type) => ({
				from: "api",
				to: type,
				keys: [type],
			})),
		]);
	});

	it("reads the command and arguments of an application", async () => {
		setEnvironment({
			applications: [
				application("web", { command: "node app", args: ["--db", "db-x1"] }),
				application("db"),
			],
		});
		expect(await find()).toEqual([
			{ from: "web", to: "db", keys: ["command"] },
		]);
	});

	it("resolves project and environment variables", async () => {
		setEnvironment({
			project: { env: "DB=db-x1" },
			env: "CACHE=cache-x1",
			applications: [
				application("api", {
					env: "A=${{project.DB}}\nB=${{environment.CACHE}}",
				}),
				application("db"),
				application("cache"),
			],
		});
		expect(await find()).toEqual([
			{ from: "api", to: "db", keys: ["A"] },
			{ from: "api", to: "cache", keys: ["B"] },
		]);
	});

	it("uses enabled domains, and only when the user can read them", async () => {
		setEnvironment({
			applications: [
				application("web", {
					env: "ON=https://on.acme.com\nOFF=https://off.acme.com",
				}),
				application("api", {
					domains: [domain("on.acme.com"), domain("off.acme.com", false)],
				}),
			],
		});
		expect(await find()).toEqual([{ from: "web", to: "api", keys: ["ON"] }]);
		expect(await find(() => true, false)).toEqual([]);
	});

	it("hides connections that touch a service the user can't open", async () => {
		setEnvironment({
			applications: [
				application("web", { env: "API=http://api-x1" }),
				application("api", { env: "DB=db-x1" }),
				application("db"),
			],
		});
		expect(await find((id) => id !== "db")).toEqual([
			{ from: "web", to: "api", keys: ["API"] },
		]);
	});

	it("does not point to one of two services on a domain when the other is hidden", async () => {
		setEnvironment({
			applications: [
				application("web", { env: "URL=https://acme.com/api" }),
				application("site", { domains: [domain("acme.com")] }),
				application("api", { domains: [domain("acme.com")] }),
			],
		});
		expect(await find((id) => id !== "api")).toEqual([]);
	});

	it("ignores a compose file left from before the source changed to Git", async () => {
		const composeFile = "services: {one: {environment: {DB: db-x1}}}";
		const compose = {
			composeId: "stack",
			appName: "stack-x1",
			env: null,
			composeType: "docker-compose",
			composeFile,
			randomize: false,
			suffix: "",
			isolatedDeployment: false,
			serviceNetworks: [],
			domains: [],
		};
		setEnvironment({
			applications: [application("db")],
			compose: [{ ...compose, sourceType: "github" }],
		});
		expect(await find()).toEqual([]);

		setEnvironment({
			applications: [application("db")],
			compose: [{ ...compose, sourceType: "raw" }],
		});
		expect(await find()).toEqual([{ from: "stack", to: "db", keys: ["DB"] }]);
	});

	it("keeps the other connections when one value can't be decrypted", async () => {
		setEnvironment({
			applications: [
				application("api", { env: "enc:v1:AAAA\nDB=db-x1" }),
				application("db"),
			],
		});
		expect(await find()).toEqual([{ from: "api", to: "db", keys: ["DB"] }]);
	});
});

describe("findEnvironmentReplicas", () => {
	const all = () => true;

	it("lists the applications with two or more replicas and where they run", async () => {
		setEnvironment({
			applications: [
				application("api", { replicas: 2 }),
				application("worker", {
					modeSwarm: { Replicated: { Replicas: 3 } },
					networkSwarm: [{ Target: "backend" }],
				}),
				application("web"),
			],
		});
		mocks.listNodes.mockResolvedValue([
			{ ID: "n1", Description: { Hostname: "node-1" } },
		]);
		mocks.listTasks.mockResolvedValue([
			{ NodeID: "n1", Status: { State: "running" } },
		]);

		const tasks = [{ node: "node-1", state: "running" }];
		expect(await findEnvironmentReplicas("env-1", all)).toEqual([
			{ serviceId: "api", desired: 2, tasks, network: "dokploy-network" },
			{ serviceId: "worker", desired: 3, tasks, network: "backend" },
		]);
		expect(mocks.listNodes).toHaveBeenCalledTimes(1);
	});

	it.each(["listNodes", "listTasks"] as const)(
		"does not report replicas as down when %s fails",
		async (method) => {
			setEnvironment({ applications: [application("api", { replicas: 2 })] });
			mocks.listNodes.mockResolvedValue([]);
			mocks.listTasks.mockResolvedValue([]);
			mocks[method].mockRejectedValue(new Error("unreachable"));

			const [api] = await findEnvironmentReplicas("env-1", all);
			expect(api).toMatchObject({ desired: 2, tasks: null });
		},
	);

	it("skips the applications the user can't open", async () => {
		setEnvironment({ applications: [application("api", { replicas: 2 })] });
		expect(await findEnvironmentReplicas("env-1", () => false)).toEqual([]);
		expect(mocks.listNodes).not.toHaveBeenCalled();
	});
});
