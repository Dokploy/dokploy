import { beforeEach, describe, expect, it, vi } from "vitest";

const remove = vi.fn();
const getService = vi.fn(() => ({ remove }));

vi.mock("@dokploy/server/constants", async () => {
	const actual = await vi.importActual<
		typeof import("@dokploy/server/constants")
	>("@dokploy/server/constants");
	return { ...actual, docker: { getService } };
});

const { removeLegacyRedis } = await import("@dokploy/server/setup/setup");

describe("removeLegacyRedis", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("removes the dokploy-redis service left by older installs", async () => {
		remove.mockResolvedValueOnce(undefined);

		await removeLegacyRedis();

		expect(getService).toHaveBeenCalledWith("dokploy-redis");
		expect(remove).toHaveBeenCalledTimes(1);
	});

	it("stays quiet when the service does not exist", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		remove.mockRejectedValueOnce({ statusCode: 404 });

		await expect(removeLegacyRedis()).resolves.toBeUndefined();
		expect(warn).not.toHaveBeenCalled();
	});

	it("warns instead of failing startup on other errors", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		remove.mockRejectedValueOnce({ statusCode: 500, message: "boom" });

		await expect(removeLegacyRedis()).resolves.toBeUndefined();
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("dokploy-redis"));
	});
});
