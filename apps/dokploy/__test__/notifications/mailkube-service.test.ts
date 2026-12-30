import { beforeEach, describe, expect, it, vi } from "vitest";

const recorded = vi.hoisted(() => ({
	inserts: [] as { table: unknown; values: Record<string, unknown> }[],
	updates: [] as { table: unknown; values: Record<string, unknown> }[],
	returned: [] as unknown[][],
	findProjects: vi.fn(),
	findNotification: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		transaction: async (run: (tx: unknown) => Promise<unknown>) =>
			run({
				insert: (table: unknown) => ({
					values: (values: Record<string, unknown>) => {
						recorded.inserts.push({ table, values });
						return {
							returning: async () => recorded.returned.shift() ?? [values],
						};
					},
				}),
				update: (table: unknown) => ({
					set: (values: Record<string, unknown>) => ({
						where: () => {
							recorded.updates.push({ table, values });
							return {
								returning: async () => recorded.returned.shift() ?? [values],
							};
						},
					}),
				}),
			}),
		query: {
			projects: { findMany: recorded.findProjects },
			notifications: { findFirst: recorded.findNotification },
		},
	},
}));

const { mailkube, notifications } = await import("@dokploy/server/db/schema");
const {
	createMailkubeNotification,
	updateMailkubeNotification,
	findNotificationById,
} = await import("@dokploy/server/services/notification");

const events = {
	appDeploy: true,
	appBuildError: false,
	databaseBackup: true,
	volumeBackup: false,
	dokployRestart: true,
	dokployBackup: false,
	dockerCleanup: true,
	serverThreshold: false,
};

const input = {
	...events,
	name: "Team mail",
	apiKey: "mk_test",
	fromAddress: "dokploy@example.com",
	toAddresses: ["ops@example.com"],
	projectIds: ["project-1"],
};

beforeEach(() => {
	recorded.inserts.length = 0;
	recorded.updates.length = 0;
	recorded.returned.length = 0;
	recorded.findProjects.mockReset();
	recorded.findNotification.mockReset();
	recorded.findProjects.mockResolvedValue([{ projectId: "project-1" }]);
});

describe("createMailkubeNotification", () => {
	it("stores the provider row, then a mailkube notification tied to it", async () => {
		recorded.returned.push([{ mailkubeId: "mk-1" }]);

		await createMailkubeNotification(input, "org-1");

		const [provider, notification] = recorded.inserts;
		expect(provider?.table).toBe(mailkube);
		expect(provider?.values).toEqual({
			apiKey: "mk_test",
			fromAddress: "dokploy@example.com",
			toAddresses: ["ops@example.com"],
		});
		expect(notification?.table).toBe(notifications);
		expect(notification?.values).toEqual({
			...events,
			mailkubeId: "mk-1",
			name: "Team mail",
			notificationType: "mailkube",
			organizationId: "org-1",
			projectIds: ["project-1"],
		});
	});

	it("rejects when the provider row is not inserted", async () => {
		recorded.returned.push([]);

		await expect(createMailkubeNotification(input, "org-1")).rejects.toThrow(
			"Error input: Inserting mailkube",
		);
		expect(recorded.inserts).toHaveLength(1);
	});

	it("rejects when the notification row is not inserted", async () => {
		recorded.returned.push([{ mailkubeId: "mk-1" }], []);

		await expect(createMailkubeNotification(input, "org-1")).rejects.toThrow(
			"Error input: Inserting notification",
		);
	});
});

describe("updateMailkubeNotification", () => {
	const update = {
		...input,
		notificationId: "notification-1",
		mailkubeId: "mk-1",
		organizationId: "org-1",
	};

	it("updates the notification, then its mailkube row", async () => {
		recorded.findNotification.mockResolvedValue({ projectIds: [] });

		await updateMailkubeNotification(update);

		const [notification, provider] = recorded.updates;
		expect(notification?.table).toBe(notifications);
		expect(notification?.values).toEqual({
			...events,
			name: "Team mail",
			organizationId: "org-1",
			projectIds: ["project-1"],
		});
		expect(provider?.table).toBe(mailkube);
		expect(provider?.values).toEqual({
			apiKey: "mk_test",
			fromAddress: "dokploy@example.com",
			toAddresses: ["ops@example.com"],
		});
	});

	it("rejects when the notification is not updated", async () => {
		recorded.findNotification.mockResolvedValue({ projectIds: [] });
		recorded.returned.push([]);

		await expect(updateMailkubeNotification(update)).rejects.toThrow(
			"Error Updating notification",
		);
		expect(recorded.updates).toHaveLength(1);
	});
});

describe("findNotificationById", () => {
	it("loads the mailkube relation", async () => {
		recorded.findNotification.mockResolvedValue({ notificationId: "n-1" });

		await findNotificationById("n-1");

		const [query] = recorded.findNotification.mock.calls[0] as [
			{ with: Record<string, boolean> },
		];
		expect(query.with.mailkube).toBe(true);
	});
});
