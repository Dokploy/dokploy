import { logger } from "@dokploy/server/lib/logger";
import { runIsolatedScheduledJob } from "@dokploy/server/utils/backups/utils";
import { describe, expect, it, vi } from "vitest";

// #6304: a failed scheduled backup must never terminate the Dokploy
// process. node-schedule re-emits a rejected job promise as a fatal
// `error` event; the runners rethrow after recording their failure, so
// the scheduler boundary has to isolate the rejection.
describe("runIsolatedScheduledJob (#6304)", () => {
	it("resolves when the job body succeeds", async () => {
		const run = vi.fn(async () => "ok");
		await expect(runIsolatedScheduledJob("backup-1", run)).resolves.toBeUndefined();
		expect(run).toHaveBeenCalledOnce();
	});

	it("swallows a rejected job body and logs it with the backup id", async () => {
		const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => logger);
		const failure = new Error("Container not found");
		const run = vi.fn(async () => {
			throw failure;
		});

		await expect(
			runIsolatedScheduledJob("backup-42", run),
		).resolves.toBeUndefined();

		expect(run).toHaveBeenCalledOnce();
		expect(errorSpy).toHaveBeenCalledWith(
			expect.objectContaining({ backup: "backup-42" }),
			expect.stringContaining("backup-42"),
		);
		errorSpy.mockRestore();
	});

	it("isolates synchronous throws as well", async () => {
		vi.spyOn(logger, "error").mockImplementation(() => logger);
		const run = vi.fn(() => {
			throw new Error("sync boom");
		}) as unknown as () => Promise<unknown>;

		await expect(
			runIsolatedScheduledJob("backup-sync", run),
		).resolves.toBeUndefined();
	});
});
