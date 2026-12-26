import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	createBackup: vi.fn(),
	findBackupById: vi.fn(),
	updateBackupById: vi.fn(),
	findPostgresById: vi.fn(),
	findComposeById: vi.fn(),
	restorePostgresBackup: vi.fn(),
	restoreComposeBackup: vi.fn(),
	restoreWebServerBackup: vi.fn(),
	findDestinationRow: vi.fn(),
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@dokploy/server/db", () => ({
	db: { query: { destinations: { findFirst: mocks.findDestinationRow } } },
}));

vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(async () => undefined),
	checkServicePermissionAndAccess: vi.fn(async () => undefined),
}));

vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	createBackup: mocks.createBackup,
	findBackupById: mocks.findBackupById,
	updateBackupById: mocks.updateBackupById,
	findPostgresById: mocks.findPostgresById,
	findComposeById: mocks.findComposeById,
	scheduleBackup: vi.fn(),
	removeScheduleBackup: vi.fn(),
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@dokploy/server/utils/restore", () => ({
	restorePostgresBackup: mocks.restorePostgresBackup,
	restoreComposeBackup: mocks.restoreComposeBackup,
	restoreWebServerBackup: mocks.restoreWebServerBackup,
}));

vi.mock("@dokploy/server/utils/backups/compose", () => ({
	runComposeBackup: vi.fn(),
}));

vi.mock("@dokploy/server/utils/backups/utils", async (importOriginal) => ({
	getBackupShortId: (
		await importOriginal<typeof import("@dokploy/server/utils/backups/utils")>()
	).getBackupShortId,
	getS3Credentials: vi.fn(),
	normalizeS3Path: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

vi.mock("@/server/api/utils/plan-limits", () => ({
	assertDatabaseBackupLimit: vi.fn(),
}));

vi.mock("@/server/utils/backup", () => ({
	removeJob: vi.fn(),
	schedule: vi.fn(),
	updateJob: vi.fn(),
}));

const { backupRouter } = await import("@/server/api/routers/backup");

const caller = backupRouter.createCaller({
	session: { activeOrganizationId: "org-a" },
	user: { id: "user-1", email: "user@example.com", role: "owner" },
} as Parameters<typeof backupRouter.createCaller>[0]);

const callerAs = (role: string) =>
	backupRouter.createCaller({
		session: { activeOrganizationId: "org-a" },
		user: { id: "user-1", email: "user@example.com", role },
	} as Parameters<typeof backupRouter.createCaller>[0]);

const ownDestination = { destinationId: "dest-a", organizationId: "org-a" };
const foreignDestination = { destinationId: "dest-b", organizationId: "org-b" };

const createInput = {
	schedule: "0 0 * * *",
	prefix: "/",
	database: "app",
	databaseType: "postgres" as const,
	postgresId: "pg-1",
	enabled: false,
};

const updateInput = {
	backupId: "backup-1",
	schedule: "0 0 * * *",
	enabled: false,
	prefix: "/",
	database: "app",
	keepLatestCount: 0,
	serviceName: null,
	metadata: {},
	databaseType: "postgres" as const,
};

const restoreInput = {
	databaseId: "pg-1",
	databaseType: "postgres" as const,
	backupType: "database" as const,
	databaseName: "app",
	backupFile: "app/2024.sql.gz",
};

const drain = async (stream: unknown) => {
	for await (const _ of stream as AsyncIterable<string>) {
	}
};

describe("backup endpoints scope destinations to the active organization", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.createBackup.mockResolvedValue({ backupId: "backup-1" });
		mocks.findBackupById.mockResolvedValue({
			backupId: "backup-1",
			postgresId: "pg-1",
			destinationId: "dest-a",
			enabled: false,
			databaseType: "postgres",
			backupType: "database",
		});
		mocks.findPostgresById.mockResolvedValue({
			postgresId: "pg-1",
			appName: "app",
			backups: [],
		});
	});

	it("rejects creating a backup on a destination from another organization", async () => {
		mocks.findDestinationRow.mockResolvedValue(foreignDestination);

		await expect(
			caller.create({ ...createInput, destinationId: "dest-b" }),
		).rejects.toMatchObject({
			message: "You don't have access to this destination.",
		});
		expect(mocks.createBackup).not.toHaveBeenCalled();
	});

	it("creates a backup on a destination of the active organization", async () => {
		mocks.findDestinationRow.mockResolvedValue(ownDestination);

		await caller.create({ ...createInput, destinationId: "dest-a" });

		expect(mocks.createBackup).toHaveBeenCalledTimes(1);
	});

	it("rejects moving a backup to a destination from another organization", async () => {
		mocks.findDestinationRow.mockResolvedValue(foreignDestination);

		await expect(
			caller.update({ ...updateInput, destinationId: "dest-b" }),
		).rejects.toMatchObject({
			message: "You don't have access to this destination.",
		});
		expect(mocks.updateBackupById).not.toHaveBeenCalled();
	});

	it("rejects restoring from a destination of another organization", async () => {
		mocks.findDestinationRow.mockResolvedValue(foreignDestination);

		const stream = await caller.restoreBackupWithLogs({
			...restoreInput,
			destinationId: "dest-b",
		});

		await expect(drain(stream)).rejects.toMatchObject({
			code: "UNAUTHORIZED",
		});
		expect(mocks.restorePostgresBackup).not.toHaveBeenCalled();
	});

	it("restores from a destination of the active organization", async () => {
		mocks.findDestinationRow.mockResolvedValue(ownDestination);

		const stream = await caller.restoreBackupWithLogs({
			...restoreInput,
			destinationId: "dest-a",
		});
		await drain(stream);

		expect(mocks.restorePostgresBackup).toHaveBeenCalledTimes(1);
	});

	it("rejects a service-less web-server schedule on a foreign destination", async () => {
		mocks.findDestinationRow.mockResolvedValue(foreignDestination);

		await expect(
			caller.create({
				...createInput,
				postgresId: undefined,
				databaseType: "web-server",
				destinationId: "dest-b",
			}),
		).rejects.toMatchObject({
			message: "You don't have access to this destination.",
		});

		expect(mocks.createBackup).not.toHaveBeenCalled();
	});
});

describe("compose backups need database credentials", () => {
	const composeCreate = {
		...createInput,
		postgresId: undefined,
		composeId: "cmp-1",
		backupType: "compose" as const,
		serviceName: "db",
		destinationId: "dest-a",
	};

	beforeEach(() => {
		vi.clearAllMocks();
		mocks.findDestinationRow.mockResolvedValue(ownDestination);
		mocks.createBackup.mockResolvedValue({ backupId: "backup-1" });
		mocks.findBackupById.mockResolvedValue({
			backupId: "backup-1",
			composeId: "cmp-1",
			destinationId: "dest-a",
			enabled: false,
			databaseType: "postgres",
			backupType: "compose",
		});
	});

	it.each([
		["postgres", undefined, "metadata.postgres.databaseUser"],
		["postgres", null, "metadata.postgres.databaseUser"],
		["postgres", { postgres: { databaseUser: "" } }, "databaseUser"],
		["postgres", { postgres: { databaseUser: { op: "x" } } }, "databaseUser"],
		["mariadb", { mariadb: { databaseUser: "app" } }, "databasePassword"],
		["mongo", { postgres: { databaseUser: "app" } }, "metadata.mongo"],
		["mysql", {}, "metadata.mysql.databaseRootPassword"],
	] as const)(
		"rejects creating a %s backup with %j",
		async (databaseType, metadata, message) => {
			await expect(
				caller.create({ ...composeCreate, databaseType, metadata }),
			).rejects.toThrow(message);
			expect(mocks.createBackup).not.toHaveBeenCalled();
		},
	);

	it("rejects removing the credentials on update", async () => {
		await expect(
			caller.update({
				...updateInput,
				destinationId: "dest-a",
				metadata: {},
			}),
		).rejects.toThrow("metadata.postgres.databaseUser");
		expect(mocks.updateBackupById).not.toHaveBeenCalled();
	});

	it("accepts complete credentials", async () => {
		const metadata = { postgres: { databaseUser: "app" } };

		await caller.create({ ...composeCreate, metadata });
		await caller.update({ ...updateInput, destinationId: "dest-a", metadata });

		expect(mocks.createBackup).toHaveBeenCalledTimes(1);
		expect(mocks.updateBackupById).toHaveBeenCalledTimes(1);
	});
});

describe("restore access by role", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.findPostgresById.mockResolvedValue({
			postgresId: "pg-1",
			appName: "app",
			backups: [{ appName: "backup-sunny-aaaaaa" }],
		});
	});

	const webServerRestore = {
		databaseId: "",
		databaseType: "web-server" as const,
		backupType: "database" as const,
		databaseName: "panel",
		backupFile: "panel.zip",
		destinationId: "dest-a",
	};

	for (const role of ["owner", "admin"]) {
		it(`${role} can run a web-server restore`, async () => {
			mocks.findDestinationRow.mockResolvedValue(ownDestination);
			const stream =
				await callerAs(role).restoreBackupWithLogs(webServerRestore);
			await drain(stream);
			expect(mocks.restoreWebServerBackup).toHaveBeenCalledTimes(1);
		});
	}

	it("a member cannot run a web-server restore (panel wipe)", async () => {
		mocks.findDestinationRow.mockResolvedValue(ownDestination);
		const stream =
			await callerAs("member").restoreBackupWithLogs(webServerRestore);
		await expect(drain(stream)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
		expect(mocks.restoreWebServerBackup).not.toHaveBeenCalled();
	});

	it("a member with service access can still restore its own database", async () => {
		mocks.findDestinationRow.mockResolvedValue(ownDestination);
		const stream = await callerAs("member").restoreBackupWithLogs({
			...restoreInput,
			destinationId: "dest-a",
		});
		await drain(stream);
		expect(mocks.restorePostgresBackup).toHaveBeenCalledTimes(1);
	});

	it.each([
		"dokploy/server1/app/backup-sunny-aaaaaa-2024.sql.gz",
		"old-prefix/app/backup-sunny-aaaaaa-2024.sql.gz",
		"app/dokploy/server1/2024.sql.gz",
		"app/backup-deleted-2024.sql.gz",
		"app/old/shop-export.sql.gz",
		"dokploy/server1/app/2024-01-01T00-00-00-000Z-aaaaaa.sql.gz",
		"nightly/app/daily-2024-01-01T00-00-00-000Z-aaaaaa.sql.gz.bin",
		"app/2024-01-01T00-00-00-000Z-aaaaaa.sql.gz",
	])("restores its own backup from %s", async (backupFile) => {
		mocks.findDestinationRow.mockResolvedValue(ownDestination);
		const stream = await callerAs("member").restoreBackupWithLogs({
			...restoreInput,
			destinationId: "dest-a",
			backupFile,
		});
		await drain(stream);
		expect(mocks.restorePostgresBackup).toHaveBeenCalledTimes(1);
	});

	it.each([
		"dokploy/server1/other-app/backup-b1-2024.sql.gz",
		"other-app/app/2024.sql.gz",
		"app/other-app/backup-b1-2024.sql.gz",
		"dokploy/server1/other-app/2024-01-01T00-00-00-000Z-bbbbbb.sql.gz",
		"dokploy/server1/other-app/2024-01-01T00-00-00-000Z-aaaaaa.sql.gz",
		"app/other-app/2024-01-01T00-00-00-000Z-bbbbbb.sql.gz",
		"dokploy/server1/app_db/2024-01-01T00-00-00-000Z-aaaaaa.sql.gz",
	])("rejects another service's backup at %s", async (backupFile) => {
		mocks.findDestinationRow.mockResolvedValue(ownDestination);
		const stream = await callerAs("member").restoreBackupWithLogs({
			...restoreInput,
			destinationId: "dest-a",
			backupFile,
		});
		const logs: string[] = [];
		for await (const log of stream as AsyncIterable<string>) logs.push(log);
		expect(logs).toContain(
			"Error: Backup file does not belong to this service",
		);
		expect(mocks.restorePostgresBackup).not.toHaveBeenCalled();
	});

	it.each([
		["dokploy/cmp_db/2024-01-01T00-00-00-000Z-kkkkkk.sql.gz", true],
		["dokploy/cmp_cache/2024-01-01T00-00-00-000Z-cccccc.sql.gz", true],
		["dokploy/cmp_oldname/2024-01-01T00-00-00-000Z-kkkkkk.sql.gz", true],
		["dokploy/cmp_oldname/2024-01-01T00-00-00-000Z-zzzzzz.sql.gz", false],
		["dokploy/cmp2_db/2024-01-01T00-00-00-000Z-kkkkkk.sql.gz", false],
		["cmp_db/other-app/2024-01-01T00-00-00-000Z-cccccc.sql.gz", false],
	])("restores %s into a compose service: %s", async (backupFile, restored) => {
		mocks.findDestinationRow.mockResolvedValue(ownDestination);
		mocks.findComposeById.mockResolvedValue({
			composeId: "cmp-1",
			appName: "cmp",
			backups: [
				{ appName: "backup-wild-kkkkkk", serviceName: "db" },
				{ appName: "backup-calm-cccccc", serviceName: "cache" },
			],
		});
		const stream = await callerAs("member").restoreBackupWithLogs({
			...restoreInput,
			databaseId: "cmp-1",
			backupType: "compose",
			destinationId: "dest-a",
			metadata: { serviceName: "db" },
			backupFile,
		});
		for await (const _ of stream as AsyncIterable<string>) {
		}
		expect(mocks.restoreComposeBackup).toHaveBeenCalledTimes(restored ? 1 : 0);
	});
});
