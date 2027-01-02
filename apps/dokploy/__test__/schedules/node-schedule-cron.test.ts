import { scheduleJob } from "node-schedule";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// node-schedule is patched to run on cron-parser 5.
describe("node-schedule with cron-parser 5", () => {
	beforeEach(() => {
		vi.useFakeTimers({ now: new Date("2026-01-01T00:00:30Z") });
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("keeps firing after the first run", () => {
		const run = vi.fn();
		const job = scheduleJob({ tz: "UTC", rule: "*/5 * * * *" }, run);

		vi.advanceTimersByTime(15 * 60 * 1000);
		expect(run).toHaveBeenCalledTimes(3);

		job.cancel();
		vi.advanceTimersByTime(15 * 60 * 1000);
		expect(run).toHaveBeenCalledTimes(3);
	});

	it("honors the timezone of the rule", () => {
		const job = scheduleJob(
			{ tz: "America/New_York", rule: "0 0 * * *" },
			vi.fn(),
		);

		expect(job.nextInvocation().getTime()).toBe(
			Date.parse("2026-01-01T05:00:00Z"),
		);
		job.cancel();
	});

	it("rejects oversized expressions instead of expanding them", () => {
		expect(scheduleJob(`${"*,".repeat(100_000)}* * * * *`, vi.fn())).toBeNull();
	});
});
