import { sendServerThresholdNotifications } from "@dokploy/server/utils/notifications/server-threshold";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	telegram: vi.fn(),
	custom: vi.fn(),
	findMany: vi.fn(),
}));
vi.mock("@dokploy/server/db", () => ({
	db: { query: { notifications: { findMany: mocks.findMany } } },
}));
vi.mock(
	"@dokploy/server/utils/notifications/utils",
	async (importOriginal) => ({
		...(await importOriginal<
			typeof import("@dokploy/server/utils/notifications/utils")
		>()),
		sendTelegramNotification: mocks.telegram,
		sendCustomNotification: mocks.custom,
	}),
);

it("labels disk alerts and recoveries in Telegram and custom webhooks", async () => {
	mocks.findMany.mockResolvedValue([{ telegram: {}, custom: {} }]);
	const payload = {
		Type: "Disk" as const,
		Value: 85,
		Threshold: 80,
		Message: "5 GiB free",
		Timestamp: "2026-01-01T10:00:00Z",
		ServerName: "<worker>",
	};
	await sendServerThresholdNotifications("org", payload);
	await sendServerThresholdNotifications("org", {
		...payload,
		Value: 70,
		Resolved: true,
	});
	expect(mocks.telegram.mock.calls[0]?.[1]).toContain("Server Disk Alert");
	expect(mocks.telegram.mock.calls[0]?.[1]).toContain("&lt;worker&gt;");
	expect(mocks.telegram.mock.calls[1]?.[1]).toContain("Server Disk Recovered");
	expect(mocks.custom).toHaveBeenNthCalledWith(
		1,
		{},
		expect.objectContaining({ type: "Disk", status: "alert" }),
	);
	expect(mocks.custom).toHaveBeenNthCalledWith(
		2,
		{},
		expect.objectContaining({
			type: "Disk",
			status: "resolved",
			currentValue: 70,
		}),
	);
});
