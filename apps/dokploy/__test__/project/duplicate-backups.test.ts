import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	createBackup: vi.fn(),
	source: vi.fn(),
	create: vi.fn(),
	checkProjectAccess: vi.fn(),
	checkServiceCreationAccess: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({ db: {} }));
vi.mock("@dokploy/server", async (importOriginal) => ({
	...(await importOriginal<typeof import("@dokploy/server")>()),
	createBackup: mocks.createBackup,
	findEnvironmentById: async () => ({
		environmentId: "env-1",
		project: { projectId: "project-1", organizationId: "org-1" },
	}),
	findPostgresById: mocks.source,
	findMySqlById: mocks.source,
	findMariadbById: mocks.source,
	findMongoById: mocks.source,
	createPostgres: mocks.create,
	createMysql: mocks.create,
	createMariadb: mocks.create,
	createMongo: mocks.create,
}));
vi.mock("@dokploy/server/services/permission", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/services/permission")
	>()),
	addNewService: vi.fn(),
	checkProjectAccess: mocks.checkProjectAccess,
	checkServiceCreationAccess: mocks.checkServiceCreationAccess,
	checkServicePermissionAndAccess: vi.fn(),
	getDomainRestriction: async () => null,
	hasPermission: async () => true,
}));
vi.mock("@/server/api/utils/audit", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/api/utils/audit")>()),
	audit: vi.fn(),
}));

const { projectRouter } = await import("@/server/api/routers/project");

const caller = projectRouter.createCaller({
	user: { id: "user-1", role: "owner" },
	session: { activeOrganizationId: "org-1" },
	req: { headers: {} },
} as never);

describe("project.duplicate backups", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it.each([
		["postgres", "postgresId"],
		["mysql", "mysqlId"],
		["mariadb", "mariadbId"],
		["mongo", "mongoId"],
	] as const)(
		"gives the copied %s backup its own appName",
		async (type, idKey) => {
			mocks.source.mockResolvedValue({
				[idKey]: "source",
				name: "db",
				appName: "db-abc123",
				mounts: [],
				backups: [
					{
						backupId: "backup-1",
						appName: "backup-source-abc123",
						schedule: "0 3 * * *",
						[idKey]: "source",
					},
				],
			});
			mocks.create.mockResolvedValue({ [idKey]: "copy" });

			await caller.duplicate({
				sourceEnvironmentId: "env-1",
				name: "copy",
				duplicateInSameProject: true,
				selectedServices: [{ id: "source", type }],
			});

			expect(mocks.createBackup).toHaveBeenCalledExactlyOnceWith({
				schedule: "0 3 * * *",
				[idKey]: "copy",
			});
		},
	);
});

it("only needs permission to create services when copying in the same project", async () => {
	vi.clearAllMocks();

	await caller.duplicate({
		sourceEnvironmentId: "env-1",
		name: "copy",
		duplicateInSameProject: true,
		selectedServices: [],
	});

	expect(mocks.checkServiceCreationAccess).toHaveBeenCalledOnce();
	expect(mocks.checkProjectAccess).not.toHaveBeenCalled();
});
