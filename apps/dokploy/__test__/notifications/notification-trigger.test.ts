import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findMany: vi.fn(),
	execAsync: vi.fn(),
	sendCustomNotification: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: { query: { notifications: { findMany: mocks.findMany } } },
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: mocks.execAsync,
	execAsyncRemote: vi.fn(),
}));

vi.mock(
	"@dokploy/server/utils/notifications/utils",
	async (importOriginal) => ({
		...(await importOriginal<object>()),
		sendCustomNotification: mocks.sendCustomNotification,
	}),
);

import { cleanupAll } from "@dokploy/server/utils/docker/utils";
import { sendDatabaseBackupNotifications } from "@dokploy/server/utils/notifications/database-backup";
import { sendDockerCleanupNotifications } from "@dokploy/server/utils/notifications/docker-cleanup";
import { sendDokployBackupNotifications } from "@dokploy/server/utils/notifications/dokploy-backup";
import { sendVolumeBackupNotifications } from "@dokploy/server/utils/notifications/volume-backup";

const customNotification = {
	custom: { customId: "c1", endpoint: "http://hook.local", headers: null },
};

const lastWhere = () => {
	const { where } = mocks.findMany.mock.calls.at(-1)?.[0] as { where: SQL };
	return new PgDialect().sqlToQuery(where);
};

beforeEach(() => {
	vi.clearAllMocks();
	mocks.findMany.mockResolvedValue([]);
});

describe("notification trigger filter", () => {
	it.each([
		[
			"databaseBackupOn",
			"error",
			() =>
				sendDatabaseBackupNotifications({
					projectName: "p",
					applicationName: "a",
					databaseType: "postgres",
					databaseName: "db",
					type: "error",
					organizationId: "org-1",
				}),
		],
		[
			"dokployBackupOn",
			"success",
			() => sendDokployBackupNotifications({ type: "success" }),
		],
		[
			"volumeBackupOn",
			"error",
			() =>
				sendVolumeBackupNotifications({
					projectName: "p",
					applicationName: "a",
					volumeName: "v",
					serviceType: "application",
					type: "error",
					organizationId: "org-1",
				}),
		],
		[
			"dockerCleanupOn",
			"error",
			() =>
				sendDockerCleanupNotifications({
					organizationId: "org-1",
					failedCommands: ["images"],
				}),
		],
	])(
		"%s only matches notifications set to both or %s",
		async (column, result, send) => {
			await send();

			const { sql, params } = lastWhere();
			expect(sql).toContain(`"notification"."${column}" in ($2, $3)`);
			expect(params.slice(1, 3)).toEqual(["both", result]);
		},
	);
});

describe("docker cleanup notification", () => {
	it("reports the failed prune steps", async () => {
		mocks.findMany.mockResolvedValue([customNotification]);

		await sendDockerCleanupNotifications({
			organizationId: "org-1",
			failedCommands: ["images", "builders"],
		});

		expect(mocks.sendCustomNotification).toHaveBeenCalledWith(
			customNotification.custom,
			expect.objectContaining({
				title: "Docker Cleanup Failed",
				status: "error",
				errorMessage: "Failed to prune: images, builders",
			}),
		);
	});

	it("stays a success when every step ran", async () => {
		mocks.findMany.mockResolvedValue([customNotification]);

		await sendDockerCleanupNotifications({ organizationId: "org-1" });

		const payload = mocks.sendCustomNotification.mock.calls[0]?.[1];
		expect(payload).toMatchObject({
			title: "Docker Cleanup",
			status: "success",
		});
		expect(payload).not.toHaveProperty("errorMessage");
		expect(lastWhere().params.slice(1, 3)).toEqual(["both", "success"]);
	});

	it("cleanupAll returns the prune steps that failed", async () => {
		mocks.execAsync.mockImplementation(async (command: string) => {
			if (command.includes("image prune")) throw new Error("daemon busy");
			return { stdout: "", stderr: "" };
		});

		await expect(cleanupAll()).resolves.toEqual(["images"]);
	});
});
