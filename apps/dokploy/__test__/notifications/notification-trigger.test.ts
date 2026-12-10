import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findMany: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: { query: { notifications: { findMany: mocks.findMany } } },
}));

import { sendDatabaseBackupNotifications } from "@dokploy/server/utils/notifications/database-backup";
import { sendDokployBackupNotifications } from "@dokploy/server/utils/notifications/dokploy-backup";
import { sendVolumeBackupNotifications } from "@dokploy/server/utils/notifications/volume-backup";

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
