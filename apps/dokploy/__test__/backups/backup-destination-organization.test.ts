import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	createBackup: vi.fn(),
	findBackupById: vi.fn(),
	updateBackupById: vi.fn(),
	findPostgresById: vi.fn(),
	restorePostgresBackup: vi.fn(),
	restoreWebServerBackup: vi.fn(),
	findDestinationRow: vi.fn(),
	isOtherServiceFolder: vi.fn(),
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
	scheduleBackup: vi.fn(),
	removeScheduleBackup: vi.fn(),
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@dokploy/server/utils/restore", () => ({
	restorePostgresBackup: mocks.restorePostgresBackup,
	restoreWebServerBackup: mocks.restoreWebServerBackup,
}));

vi.mock("@dokploy/server/utils/backups/compose", () => ({
	runComposeBackup: vi.fn(),
}));

vi.mock("@dokploy/server/utils/backups/utils", () => ({
	getS3Credentials: vi.fn(),
	isOtherServiceFolder: mocks.isOtherServiceFolder,
	normalizeS3Path: (prefix: string) => prefix.trim().replace(/^\/+|\/+$/g, ""),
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

describe("restore access by role", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.findPostgresById.mockResolvedValue({
			postgresId: "pg-1",
			appName: "app",
			backups: [
				{
					backupId: "b-1",
					appName: "backup-a1",
					prefix: "dokploy/server1",
					customName: null,
				},
			],
		});
		mocks.isOtherServiceFolder.mockResolvedValue(false);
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
		"dokploy/server1/app/backup-a1-2024.sql.gz",
		"old-prefix/app/backup-a1-2024.sql.gz",
		"app/dokploy/server1/2024.sql.gz",
		"app/backup-deleted-2024.sql.gz",
		"dokploy/server1/app/2024.sql.gz",
		"dokploy/server1/app/daily-2024-a1.sql.gz",
		"app/2024-a1.sql.gz",
		"old-prefix/app/2024.sql.gz",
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
		"app/other-app/backup-b1-2024.sql.gz",
		"other-app/app/backup-b1-2024.sql.gz",
		"dokploy/server1/other-app/2024.sql.gz",
		"old-prefix/app/backup-b1-2024.sql.gz",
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
		["app/other-app/2024.sql.gz", "app/other-app/"],
		["other-app/app/2024.sql.gz", "other-app/app/"],
		["dokploy/server1/app/2024.sql.gz", "dokploy/server1/app/"],
	])(
		"rejects %s when another service's folder is in the path",
		async (backupFile, dir) => {
			mocks.findDestinationRow.mockResolvedValue(ownDestination);
			mocks.isOtherServiceFolder.mockResolvedValue(true);
			const stream = await callerAs("member").restoreBackupWithLogs({
				...restoreInput,
				destinationId: "dest-a",
				backupFile,
			});
			const logs: string[] = [];
			for await (const log of stream as AsyncIterable<string>) logs.push(log);
			expect(mocks.isOtherServiceFolder).toHaveBeenCalledWith(dir, ["app"]);
			expect(logs).toContain(
				"Error: Backup file does not belong to this service",
			);
			expect(mocks.restorePostgresBackup).not.toHaveBeenCalled();
		},
	);

	it("restores its own custom name starting with backup from an old prefix", async () => {
		mocks.findPostgresById.mockResolvedValue({
			postgresId: "pg-1",
			appName: "app",
			backups: [
				{
					backupId: "b-1",
					appName: "backup-a1",
					prefix: "nightly",
					customName: "backup-prod",
				},
			],
		});
		mocks.findDestinationRow.mockResolvedValue(ownDestination);
		const stream = await callerAs("member").restoreBackupWithLogs({
			...restoreInput,
			destinationId: "dest-a",
			backupFile: "daily/app/backup-prod-2026-12-07T00-00-00-000Z.sql.gz",
		});
		await drain(stream);
		expect(mocks.restorePostgresBackup).toHaveBeenCalledTimes(1);
	});
});
