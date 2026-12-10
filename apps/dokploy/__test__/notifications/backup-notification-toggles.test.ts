import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@dokploy/server/db", () => ({
	db: { query: { notifications: { findMany } } },
}));

import { sendDatabaseBackupNotifications } from "@dokploy/server/utils/notifications/database-backup";
import { sendDokployBackupNotifications } from "@dokploy/server/utils/notifications/dokploy-backup";
import { sendVolumeBackupNotifications } from "@dokploy/server/utils/notifications/volume-backup";

type Outcome = "success" | "error";

const senders: Record<string, (type: Outcome) => Promise<unknown>> = {
	databaseBackup: (type) =>
		sendDatabaseBackupNotifications({
			projectName: "acme",
			applicationName: "payments-db",
			databaseType: "postgres",
			databaseName: "payments",
			organizationId: "org-1",
			type,
		}),
	volumeBackup: (type) =>
		sendVolumeBackupNotifications({
			projectName: "acme",
			applicationName: "web",
			volumeName: "uploads",
			serviceType: "application",
			organizationId: "org-1",
			type,
		}),
	dokployBackup: (type) => sendDokployBackupNotifications({ type }),
};

const renderWhere = () => {
	const { where } = findMany.mock.calls[0]?.[0] as { where: SQL };
	return new PgDialect().sqlToQuery(where).sql;
};

beforeEach(() => {
	findMany.mockReset();
	findMany.mockResolvedValue([]);
});

describe.each(Object.keys(senders))("%s notifications", (toggle) => {
	it("only selects channels subscribed to failures when the backup fails", async () => {
		await senders[toggle]?.("error");

		const where = renderWhere();
		expect(where).toContain(`"${toggle}Failure"`);
		expect(where).not.toContain(`"${toggle}Success"`);
	});

	it("only selects channels subscribed to successes when the backup succeeds", async () => {
		await senders[toggle]?.("success");

		const where = renderWhere();
		expect(where).toContain(`"${toggle}Success"`);
		expect(where).not.toContain(`"${toggle}Failure"`);
	});
});
