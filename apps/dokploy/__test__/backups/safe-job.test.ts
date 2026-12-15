import { cancelJob } from "node-schedule";
import { afterEach, describe, expect, it, vi } from "vitest";

const logged = vi.hoisted(() => vi.fn());
vi.mock("@dokploy/server/lib/logger", () => ({
	logger: { error: logged },
}));

const { scheduleSafeJob } = await import(
	"@dokploy/server/utils/crons/safe-job"
);

afterEach(() => {
	cancelJob("safe-job-test");
	logged.mockReset();
});

describe("scheduleSafeJob", () => {
	it("logs a rejected job instead of crashing the process", async () => {
		const unhandled = vi.fn();
		process.on("unhandledRejection", unhandled);
		const job = scheduleSafeJob("safe-job-test", "0 0 1 1 *", async () => {
			throw new Error("Container not found");
		});

		job.invoke();
		await new Promise((resolve) => setTimeout(resolve, 20));
		process.off("unhandledRejection", unhandled);

		expect(unhandled).not.toHaveBeenCalled();
		expect(logged).toHaveBeenCalledWith(
			expect.objectContaining({ job: "safe-job-test" }),
			"Scheduled job failed",
		);
	});

	it("survives an 'error' event emitted on the job", () => {
		const job = scheduleSafeJob("safe-job-test", "0 0 1 1 *", () => {});

		expect(() => job.emit("error", new Error("boom"))).not.toThrow();
		expect(logged).toHaveBeenCalledOnce();
	});
});
