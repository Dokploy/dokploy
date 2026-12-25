import { beforeEach, describe, expect, it, vi } from "vitest";

const SERVICES = [
	["libsql", "libsql", "libsqlId"],
	["mariadb", "mariadb", "mariadbId"],
	["mongo", "mongo", "mongoId"],
	["mysql", "mysql", "mysqlId"],
	["postgres", "postgres", "postgresId"],
	["redis", "redis", "redisId"],
	["application", "applications", "applicationId"],
	["compose", "compose", "composeId"],
] as const;

const mocks = vi.hoisted(() => ({
	environment: vi.fn(),
	duplicateEnvironment: vi.fn(),
	source: vi.fn(),
	create: vi.fn(),
	createDomain: vi.fn(),
	addNewService: vi.fn(),
	checkPermission: vi.fn(),
	findMemberByUserId: vi.fn(),
	getAccessibleServerIds: vi.fn(),
	assertServiceRepositoryAllowed: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({ db: {} }));
vi.mock("@dokploy/server", async (importOriginal) => ({
	...(await importOriginal<typeof import("@dokploy/server")>()),
	assertServiceRepositoryAllowed: mocks.assertServiceRepositoryAllowed,
	duplicateEnvironment: mocks.duplicateEnvironment,
	findEnvironmentById: mocks.environment,
	getAccessibleServerIds: mocks.getAccessibleServerIds,
	createDomain: mocks.createDomain,
	findApplicationById: (id: string) => mocks.source("application", id),
	findComposeById: (id: string) => mocks.source("compose", id),
	findLibsqlById: (id: string) => mocks.source("libsql", id),
	findMariadbById: (id: string) => mocks.source("mariadb", id),
	findMongoById: (id: string) => mocks.source("mongo", id),
	findMySqlById: (id: string) => mocks.source("mysql", id),
	findPostgresById: (id: string) => mocks.source("postgres", id),
	findRedisById: (id: string) => mocks.source("redis", id),
	createApplication: (input: unknown) => mocks.create("application", input),
	createCompose: (input: unknown) => mocks.create("compose", input),
	createLibsql: (input: unknown) => mocks.create("libsql", input),
	createMariadb: (input: unknown) => mocks.create("mariadb", input),
	createMongo: (input: unknown) => mocks.create("mongo", input),
	createMysql: (input: unknown) => mocks.create("mysql", input),
	createPostgres: (input: unknown) => mocks.create("postgres", input),
	createRedis: (input: unknown) => mocks.create("redis", input),
}));
vi.mock("@dokploy/server/services/permission", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/services/permission")
	>()),
	addNewEnvironment: vi.fn(),
	addNewService: mocks.addNewService,
	checkEnvironmentAccess: vi.fn(),
	checkEnvironmentCreationPermission: vi.fn(),
	checkPermission: mocks.checkPermission,
	checkServicePermissionAndAccess: vi.fn(),
	findMemberByUserId: mocks.findMemberByUserId,
	getDomainRestriction: async () => null,
	hasPermission: async () => true,
}));
vi.mock("@/server/api/utils/audit", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/api/utils/audit")>()),
	audit: vi.fn(),
}));

const { environmentRouter } = await import("@/server/api/routers/environment");

const callerAs = (role: "owner" | "member") =>
	environmentRouter.createCaller({
		user: { id: "user-1", role },
		session: { activeOrganizationId: "org-1" },
		req: { headers: {} },
	} as never);

const idKeyOf = (type: string) =>
	SERVICES.find(([service]) => service === type)![2];

const environmentWith = (
	types: readonly string[],
	serverId: string | null = null,
) => ({
	environmentId: "env-1",
	projectId: "project-1",
	project: { projectId: "project-1", organizationId: "org-1" },
	...Object.fromEntries(
		SERVICES.map(([type, relation, idKey]) => [
			relation,
			types.includes(type) ? [{ [idKey]: `${type}-source`, serverId }] : [],
		]),
	),
});

const input = { environmentId: "env-1", name: "production-copy" };

describe("environment.duplicate services", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.checkPermission.mockResolvedValue(undefined);
		mocks.assertServiceRepositoryAllowed.mockResolvedValue(undefined);
		mocks.duplicateEnvironment.mockResolvedValue({
			environmentId: "env-2",
			name: input.name,
		});
		mocks.source.mockImplementation(async (type: string, id: string) => ({
			[idKeyOf(type)]: id,
			name: type,
			appName: `${type}-abc123`,
			domains: [],
			security: [],
			ports: [],
			redirects: [],
			mounts: [],
			backups: [],
		}));
		mocks.create.mockImplementation(async (type: string) => ({
			[idKeyOf(type)]: `${type}-copy`,
			appName: `${type}-def456`,
		}));
	});

	it("copies every service into the new environment", async () => {
		mocks.environment.mockResolvedValue(
			environmentWith(SERVICES.map(([type]) => type)),
		);

		await callerAs("owner").duplicate(input);

		expect(mocks.create).toHaveBeenCalledTimes(SERVICES.length);
		for (const [type] of SERVICES) {
			expect(mocks.create).toHaveBeenCalledWith(
				type,
				expect.objectContaining({ environmentId: "env-2", name: type }),
			);
			expect(mocks.addNewService).toHaveBeenCalledWith(
				expect.anything(),
				`${type}-copy`,
			);
		}
	});

	it.each(["application", "compose"])(
		"disables the copied %s domains",
		async (type) => {
			mocks.environment.mockResolvedValue(environmentWith([type]));
			mocks.source.mockResolvedValue({
				[idKeyOf(type)]: `${type}-source`,
				name: type,
				appName: `${type}-abc123`,
				domains: [{ domainId: "domain-1", host: "app.test", enabled: true }],
				security: [],
				ports: [],
				redirects: [],
				mounts: [],
			});

			await callerAs("owner").duplicate(input);

			expect(mocks.createDomain).toHaveBeenCalledExactlyOnceWith({
				host: "app.test",
				enabled: false,
				[idKeyOf(type)]: `${type}-copy`,
				domainType: type,
			});
		},
	);

	it("only copies the services a member can access", async () => {
		mocks.environment.mockResolvedValue(environmentWith(["postgres", "redis"]));
		mocks.findMemberByUserId.mockResolvedValue({
			accessedEnvironments: ["env-1"],
			accessedServices: ["redis-source"],
		});

		await callerAs("member").duplicate(input);

		expect(mocks.create).toHaveBeenCalledExactlyOnceWith(
			"redis",
			expect.objectContaining({ environmentId: "env-2" }),
		);
	});

	it("creates nothing when the user cannot create services", async () => {
		mocks.environment.mockResolvedValue(environmentWith(["redis"]));
		mocks.checkPermission.mockRejectedValue(new Error("Permission denied"));

		await expect(callerAs("owner").duplicate(input)).rejects.toThrow(
			"Permission denied",
		);

		expect(mocks.duplicateEnvironment).not.toHaveBeenCalled();
	});

	it("creates nothing when a repository is not allowed", async () => {
		mocks.environment.mockResolvedValue(environmentWith(["application"]));
		mocks.assertServiceRepositoryAllowed.mockRejectedValue(
			new Error("Repository not allowed"),
		);

		await expect(callerAs("owner").duplicate(input)).rejects.toThrow(
			"Repository not allowed",
		);

		expect(mocks.duplicateEnvironment).not.toHaveBeenCalled();
	});

	it.each(SERVICES.map(([type]) => type))(
		"creates nothing when the user cannot access the %s server",
		async (type) => {
			mocks.environment.mockResolvedValue(environmentWith([type], "server-1"));
			mocks.getAccessibleServerIds.mockResolvedValue(new Set(["server-2"]));

			await expect(callerAs("owner").duplicate(input)).rejects.toThrow(
				"You are not authorized to access a server",
			);

			expect(mocks.duplicateEnvironment).not.toHaveBeenCalled();
		},
	);

	it("creates nothing when the user cannot access the build server", async () => {
		mocks.environment.mockResolvedValue(
			environmentWith(["application"], "server-1"),
		);
		mocks.source.mockResolvedValue({ buildServerId: "server-2" });
		mocks.getAccessibleServerIds.mockResolvedValue(new Set(["server-1"]));

		await expect(callerAs("owner").duplicate(input)).rejects.toThrow(
			"You are not authorized to access a server",
		);

		expect(mocks.duplicateEnvironment).not.toHaveBeenCalled();
	});

	it("copies services on a server the user can access", async () => {
		mocks.environment.mockResolvedValue(environmentWith(["redis"], "server-1"));
		mocks.getAccessibleServerIds.mockResolvedValue(new Set(["server-1"]));

		await callerAs("owner").duplicate(input);

		expect(mocks.create).toHaveBeenCalledOnce();
	});

	it("still duplicates an environment without services", async () => {
		mocks.environment.mockResolvedValue(environmentWith([]));

		await expect(callerAs("owner").duplicate(input)).resolves.toMatchObject({
			environmentId: "env-2",
		});

		expect(mocks.create).not.toHaveBeenCalled();
		expect(mocks.checkPermission).not.toHaveBeenCalled();
	});
});
