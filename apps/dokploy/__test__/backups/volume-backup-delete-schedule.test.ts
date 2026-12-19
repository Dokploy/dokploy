import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findVolumeBackupById: vi.fn(),
	removeVolumeBackup: vi.fn(),
	removeVolumeBackupJob: vi.fn(),
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@dokploy/server/db", () => ({
	db: { query: {} },
}));

vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(async () => undefined),
	checkServicePermissionAndAccess: vi.fn(async () => undefined),
}));

vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	createVolumeBackup: vi.fn(),
	findVolumeBackupById: mocks.findVolumeBackupById,
	updateVolumeBackup: vi.fn(),
	scheduleVolumeBackup: vi.fn(),
	removeVolumeBackupJob: mocks.removeVolumeBackupJob,
	removeVolumeBackup: mocks.removeVolumeBackup,
	restoreVolume: vi.fn(),
	runVolumeBackup: vi.fn(),
	assertVolumeBelongsToService: vi.fn(async () => {}),
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@dokploy/server/services/server", () => ({
	findServerById: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsyncRemote: vi.fn(),
	execAsyncStream: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

vi.mock("@/server/api/utils/plan-limits", () => ({
	assertVolumeBackupLimit: vi.fn(),
}));

vi.mock("@/server/utils/backup", () => ({
	removeJob: vi.fn(),
	schedule: vi.fn(),
	updateJob: vi.fn(),
}));

const { volumeBackupsRouter } = await import(
	"@/server/api/routers/volume-backups"
);

const caller = volumeBackupsRouter.createCaller({
	session: { id: "session-1", activeOrganizationId: "org-a" },
	user: { id: "user-1", email: "user@example.com", role: "owner" },
} as Parameters<typeof volumeBackupsRouter.createCaller>[0]);

describe("deleting a volume backup", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.findVolumeBackupById.mockResolvedValue({
			volumeBackupId: "vb-1",
			applicationId: "app-1",
			cronExpression: "0 0 * * *",
			enabled: true,
		});
		mocks.removeVolumeBackup.mockResolvedValue({ volumeBackupId: "vb-1" });
	});

	it("unregisters the scheduled job of the deleted backup", async () => {
		await caller.delete({ volumeBackupId: "vb-1" });

		expect(mocks.removeVolumeBackup).toHaveBeenCalledWith("vb-1");
		expect(mocks.removeVolumeBackupJob).toHaveBeenCalledWith("vb-1");
	});

	it("unregisters the job before deleting the row", async () => {
		await caller.delete({ volumeBackupId: "vb-1" });

		const [jobRemovedAt] = mocks.removeVolumeBackupJob.mock.invocationCallOrder;
		const [rowRemovedAt] = mocks.removeVolumeBackup.mock.invocationCallOrder;
		expect(jobRemovedAt).toBeLessThan(rowRemovedAt ?? 0);
	});
});
