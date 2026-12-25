import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDeploymentDuration } from "@/lib/deployment-duration";

const START = "2026-01-01T10:00:00.000Z";

describe("formatDeploymentDuration", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-01-01T10:03:05.000Z"));
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("counts up to now while the deployment is running", () => {
		expect(formatDeploymentDuration(START, null, "running")).toBe("3m 05s");
		vi.setSystemTime(new Date("2026-01-01T13:00:00.000Z"));
		expect(formatDeploymentDuration(START, null, "running")).toBe("180m 00s");
	});

	it("uses finishedAt when it is set", () => {
		expect(
			formatDeploymentDuration(START, "2026-01-01T10:00:42.000Z", "done"),
		).toBe("42s");
		expect(
			formatDeploymentDuration(START, "2026-01-01T10:01:02.000Z", "cancelled"),
		).toBe("1m 02s");
	});

	it("does not keep counting a cancelled deployment without finishedAt", () => {
		expect(formatDeploymentDuration(START, null, "cancelled")).toBe("—");
		vi.setSystemTime(new Date("2026-01-01T13:00:00.000Z"));
		expect(formatDeploymentDuration(START, null, "cancelled")).toBe("—");
	});

	it("shows a dash for a deployment that never started", () => {
		expect(formatDeploymentDuration(null, null, "running")).toBe("—");
	});

	it("keeps the recorded duration of a finished backup", () => {
		for (const status of ["done", "error"]) {
			expect(
				formatDeploymentDuration(START, "2026-01-01T10:02:07.000Z", status),
			).toBe("2m 07s");
		}
	});

	it("does not count up a backup without finishedAt unless it is running", () => {
		for (const status of ["cancelled", "done", "error", null]) {
			expect(formatDeploymentDuration(START, null, status)).toBe("—");
		}
	});
});
