import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findFirst: vi.fn(),
	getPublicIpWithFallback: vi.fn(),
	updateReturning: vi.fn(),
	updateSet: vi.fn(),
	updateWhere: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			webServerSettings: {
				findFirst: mocks.findFirst,
			},
		},
		update: () => ({
			set: (values: unknown) => {
				mocks.updateSet(values);
				return {
					where: (clause: unknown) => {
						mocks.updateWhere(clause);
						return {
							returning: mocks.updateReturning,
						};
					},
				};
			},
		}),
	},
}));

vi.mock("@dokploy/server/wss/utils", () => ({
	getPublicIpWithFallback: mocks.getPublicIpWithFallback,
}));

const { syncPublicServerIp } = await import(
	"@dokploy/server/services/web-server-settings"
);

beforeEach(() => {
	vi.clearAllMocks();
	mocks.updateReturning.mockResolvedValue([{ id: "settings-1" }]);
});

describe("syncPublicServerIp", () => {
	it("updates stored serverIp when autoSyncServerIp is enabled and public IP changed", async () => {
		mocks.findFirst.mockResolvedValue({
			id: "settings-1",
			serverIp: "203.0.113.10",
			autoSyncServerIp: true,
		});
		mocks.getPublicIpWithFallback.mockResolvedValue("203.0.113.42");

		await expect(syncPublicServerIp()).resolves.toBe("203.0.113.42");
		expect(mocks.updateSet).toHaveBeenCalledWith(
			expect.objectContaining({
				serverIp: "203.0.113.42",
			}),
		);
		expect(mocks.updateWhere).toHaveBeenCalledTimes(1);
	});

	it("fills stored serverIp when it is missing or empty", async () => {
		mocks.findFirst.mockResolvedValue({
			id: "settings-1",
			serverIp: "",
			autoSyncServerIp: true,
		});
		mocks.getPublicIpWithFallback.mockResolvedValue("198.51.100.7");

		await expect(syncPublicServerIp()).resolves.toBe("198.51.100.7");
		expect(mocks.updateSet).toHaveBeenCalledWith(
			expect.objectContaining({
				serverIp: "198.51.100.7",
			}),
		);
	});

	it("skips lookup and writes when autoSyncServerIp is disabled", async () => {
		mocks.findFirst.mockResolvedValue({
			id: "settings-1",
			serverIp: "198.51.100.2",
			autoSyncServerIp: false,
		});

		await expect(syncPublicServerIp()).resolves.toBe("198.51.100.2");
		expect(mocks.getPublicIpWithFallback).not.toHaveBeenCalled();
		expect(mocks.updateSet).not.toHaveBeenCalled();
	});

	it("skips database writes when stored public IP is already current", async () => {
		mocks.findFirst.mockResolvedValue({
			id: "settings-1",
			serverIp: "203.0.113.42",
			autoSyncServerIp: true,
		});
		mocks.getPublicIpWithFallback.mockResolvedValue("203.0.113.42");

		await expect(syncPublicServerIp()).resolves.toBe("203.0.113.42");
		expect(mocks.updateSet).not.toHaveBeenCalled();
	});

	it("preserves private or Tailscale serverIp instead of overwriting it", async () => {
		mocks.findFirst.mockResolvedValue({
			id: "settings-1",
			serverIp: "100.64.10.5",
			autoSyncServerIp: true,
		});
		mocks.getPublicIpWithFallback.mockResolvedValue("203.0.113.42");

		await expect(syncPublicServerIp()).resolves.toBe("100.64.10.5");
		expect(mocks.updateSet).not.toHaveBeenCalled();
	});

	it("keeps existing stored IP without writing when public IP lookup returns null", async () => {
		mocks.findFirst.mockResolvedValue({
			id: "settings-1",
			serverIp: "203.0.113.10",
			autoSyncServerIp: true,
		});
		mocks.getPublicIpWithFallback.mockResolvedValue(null);

		await expect(syncPublicServerIp()).resolves.toBe("203.0.113.10");
		expect(mocks.updateSet).not.toHaveBeenCalled();
	});

	it("returns latest saved IP when conditional startup update loses a concurrent race", async () => {
		mocks.findFirst
			.mockResolvedValueOnce({
				id: "settings-1",
				serverIp: "203.0.113.10",
				autoSyncServerIp: true,
			})
			.mockResolvedValueOnce({
				id: "settings-1",
				serverIp: "10.0.0.50",
				autoSyncServerIp: false,
			});
		mocks.getPublicIpWithFallback.mockResolvedValue("203.0.113.42");
		mocks.updateReturning.mockResolvedValueOnce([]);

		await expect(syncPublicServerIp()).resolves.toBe("10.0.0.50");
	});
});
