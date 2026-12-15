import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	execAsyncRemote: vi.fn(),
	sendDatabaseBackupNotifications: vi.fn(),
}));

vi.mock("@dokploy/server/services/deployment", () => ({
	createDeploymentBackup: vi.fn(async () => ({
		deploymentId: "dep-1",
		logPath: "/tmp/dep-1.log",
	})),
	updateDeploymentStatus: vi.fn(),
}));

vi.mock("@dokploy/server/services/destination", () => ({
	findDestinationByIdForOrganization: vi.fn(async () => ({ bucket: "b" })),
}));

vi.mock("@dokploy/server/services/environment", () => ({
	findEnvironmentById: vi.fn(async () => ({ projectId: "project-1" })),
}));

vi.mock("@dokploy/server/services/project", () => ({
	findProjectById: vi.fn(async () => ({
		name: "project",
		organizationId: "org-a",
	})),
}));

vi.mock("@dokploy/server/utils/notifications/database-backup", () => ({
	sendDatabaseBackupNotifications: mocks.sendDatabaseBackupNotifications,
}));

vi.mock("@dokploy/server/utils/backups/utils", async (importOriginal) => ({
	...(await importOriginal<object>()),
	getBackupCommand: vi.fn(() => "echo backup"),
	getRcloneFlags: vi.fn(() => []),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: vi.fn(),
	execAsyncRemote: mocks.execAsyncRemote,
}));

const { ExecError } = await import("@dokploy/server/utils/process/ExecError");
const { getBackupErrorMessage } = await import(
	"@dokploy/server/utils/backups/utils"
);
const { runMySqlBackup } = await import("@dokploy/server/utils/backups/mysql");

const reason =
	"Service mysql-app is scaled to 0, there is no container to back up";

const remoteError = () =>
	new ExecError("Remote command failed with exit code 1", {
		command: "secret command",
		stderr: `${reason}\n`,
		exitCode: 1,
		serverId: "server-1",
	});

beforeEach(() => {
	vi.clearAllMocks();
});

describe("getBackupErrorMessage", () => {
	it("adds the stderr of a remote command to the message", () => {
		expect(getBackupErrorMessage(remoteError())).toBe(
			`Remote command failed with exit code 1: ${reason}`,
		);
	});

	it("does not repeat stderr that local exec already put in the message", () => {
		const error = new ExecError(
			`Command execution failed: Command failed: [command omitted]\n${reason}\n`,
			{ command: "secret command", stderr: `${reason}\n`, exitCode: 1 },
		);

		expect(getBackupErrorMessage(error)).toBe(error.message);
	});

	it("falls back when there is no message", () => {
		expect(getBackupErrorMessage("boom")).toBe("Error message not provided");
	});
});

describe("runMySqlBackup on a remote server", () => {
	it("sends the reason the backup failed in the notification", async () => {
		mocks.execAsyncRemote.mockRejectedValue(remoteError());
		const mysql = {
			name: "db",
			appName: "mysql-app",
			environmentId: "env-1",
			serverId: "server-1",
		};
		const backup = {
			backupId: "backup-1",
			database: "app",
			destinationId: "dest-a",
			prefix: "/",
			databaseType: "mysql",
			backupType: "database",
		};

		await expect(
			runMySqlBackup(mysql as never, backup as never),
		).rejects.toBeInstanceOf(ExecError);

		expect(mocks.sendDatabaseBackupNotifications).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "error",
				errorMessage: expect.stringContaining(reason),
			}),
		);
	});
});
