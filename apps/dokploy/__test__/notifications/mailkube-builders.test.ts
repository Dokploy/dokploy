import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/services/logs-and-metrics/provider-fetch", () => ({
	providerFetch: (url: string, init?: RequestInit) =>
		globalThis.fetch(url, init),
}));

const { db } = await import("@dokploy/server/db");
const { sendBuildErrorNotifications } = await import(
	"@dokploy/server/utils/notifications/build-error"
);
const { sendBuildSuccessNotifications } = await import(
	"@dokploy/server/utils/notifications/build-success"
);
const { sendDatabaseBackupNotifications } = await import(
	"@dokploy/server/utils/notifications/database-backup"
);
const { sendDockerCleanupNotifications } = await import(
	"@dokploy/server/utils/notifications/docker-cleanup"
);
const { sendDokployBackupNotifications } = await import(
	"@dokploy/server/utils/notifications/dokploy-backup"
);
const { sendDokployRestartNotifications } = await import(
	"@dokploy/server/utils/notifications/dokploy-restart"
);
const { sendServerThresholdNotifications } = await import(
	"@dokploy/server/utils/notifications/server-threshold"
);
const { sendVolumeBackupNotifications } = await import(
	"@dokploy/server/utils/notifications/volume-backup"
);

const mailkubeUrl = "https://api.mailkube.com/mta/v1/emails";
const discordUrl = "https://discord.example.com/hook";

const mailkube = {
	mailkubeId: "mk-1",
	apiKey: "mk_test",
	fromAddress: "dokploy@example.com",
	toAddresses: ["ops@example.com", "dev@example.com"],
};

const reply = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});

const fetchMock = vi.fn();

const findMany = db.query.notifications.findMany as unknown as ReturnType<
	typeof vi.fn
>;

const sentToMailkube = () =>
	fetchMock.mock.calls.filter(([url]) => url === mailkubeUrl);

const bodyOf = (call: unknown[]) =>
	JSON.parse((call[1] as RequestInit).body as string) as {
		from: string;
		to: string[];
		subject: string;
		html: string;
	};

const senders = [
	{
		name: "sendBuildSuccessNotifications",
		subject: "Build success for dokploy",
		text: "web-app",
		run: () =>
			sendBuildSuccessNotifications({
				projectName: "Shop",
				applicationName: "web-app",
				applicationType: "application",
				buildLink: "https://dokploy.example.com/build/1",
				organizationId: "org-1",
				projectId: "project-1",
				domains: [],
				environmentName: "production",
			}),
	},
	{
		name: "sendBuildErrorNotifications",
		subject: "Build failed for dokploy",
		text: "web-app",
		run: () =>
			sendBuildErrorNotifications({
				projectName: "Shop",
				applicationName: "web-app",
				applicationType: "application",
				errorMessage: "exit code 1",
				buildLink: "https://dokploy.example.com/build/1",
				organizationId: "org-1",
				projectId: "project-1",
			}),
	},
	{
		name: "sendDatabaseBackupNotifications",
		subject: "Database backup for dokploy",
		text: "orders-db",
		run: () =>
			sendDatabaseBackupNotifications({
				projectName: "Shop",
				applicationName: "orders-db",
				databaseType: "postgres",
				type: "success",
				organizationId: "org-1",
				projectId: "project-1",
				databaseName: "orders",
			}),
	},
	{
		name: "sendVolumeBackupNotifications",
		subject: "Volume Backup Successful - web-app",
		text: "web-app",
		run: () =>
			sendVolumeBackupNotifications({
				projectName: "Shop",
				applicationName: "web-app",
				volumeName: "uploads",
				serviceType: "application",
				type: "success",
				organizationId: "org-1",
				projectId: "project-1",
				backupSize: "12 MB",
			}),
	},
	{
		name: "sendDokployBackupNotifications",
		subject: "Dokploy instance backup",
		text: "backup",
		run: () => sendDokployBackupNotifications({ type: "success" }),
	},
	{
		name: "sendDockerCleanupNotifications",
		subject: "Docker cleanup for dokploy",
		text: "Removed 3 unused images",
		run: () =>
			sendDockerCleanupNotifications("org-1", "Removed 3 unused images"),
	},
	{
		name: "sendDokployRestartNotifications",
		subject: "Dokploy Server Restarted",
		text: "restart",
		run: () => sendDokployRestartNotifications(),
	},
	{
		name: "sendServerThresholdNotifications",
		subject: "Server CPU alert for edge-1",
		text: "edge-1",
		run: () =>
			sendServerThresholdNotifications("org-1", {
				Type: "CPU",
				Value: 91,
				Threshold: 80,
				Message: "CPU above threshold",
				Timestamp: "2026-12-29T10:00:00.000Z",
				ServerName: "edge-1",
			}),
	},
];

beforeEach(() => {
	fetchMock.mockReset();
	fetchMock.mockImplementation(async (url: string) =>
		url === mailkubeUrl
			? reply(200, { id: "em_test", message_id: "<test@msg.example.com>" })
			: new Response(null, { status: 204 }),
	);
	vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
	vi.unstubAllGlobals();
	findMany.mockReset();
});

describe("event builders through a Mailkube notification", () => {
	it.each(senders)(
		"$name sends one rendered email to the configured recipients",
		async ({ run, subject, text }) => {
			findMany.mockResolvedValue([{ mailkube }]);

			await run();

			expect(sentToMailkube()).toHaveLength(1);
			const body = bodyOf(sentToMailkube()[0] as unknown[]);
			expect(body.subject).toBe(subject);
			expect(body.to).toEqual(mailkube.toAddresses);
			expect(body.from).toBe(mailkube.fromAddress);
			expect(body.html).toContain("<html");
			expect(body.html.toLowerCase()).toContain(text.toLowerCase());
		},
	);

	it("sends nothing else when only Mailkube is configured", async () => {
		findMany.mockResolvedValue([{ email: null, resend: null, mailkube }]);

		await sendDockerCleanupNotifications("org-1");

		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("sends nothing when the notification has no provider", async () => {
		findMany.mockResolvedValue([{}]);

		await sendDockerCleanupNotifications("org-1");

		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("logs a Mailkube refusal and still serves the next notification", async () => {
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fetchMock.mockImplementation(async (url: string) =>
			url === mailkubeUrl
				? reply(403, {
						name: "invalid_api_key",
						message: "Invalid API key",
						statusCode: 403,
					})
				: new Response(null, { status: 204 }),
		);
		findMany.mockResolvedValue([
			{ mailkube },
			{ discord: { webhookUrl: discordUrl, decoration: false } },
		]);

		await sendDockerCleanupNotifications("org-1");

		expect(sentToMailkube()).toHaveLength(1);
		expect(fetchMock.mock.calls.map(([url]) => url)).toContain(discordUrl);
		expect(
			log.mock.calls.some(
				([logged]) =>
					logged instanceof Error &&
					logged.message ===
						"Failed to send Mailkube notification Invalid API key",
			),
		).toBe(true);
	});
});
