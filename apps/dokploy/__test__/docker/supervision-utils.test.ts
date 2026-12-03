import { describe, expect, it } from "vitest";
import {
	deriveSupervisionState,
	getCrashLoopExpiryDelayMs,
	resolveDefaultTerminalWay,
} from "@/components/dashboard/docker/terminal/supervision-utils";

describe("deriveSupervisionState", () => {
	const now = Date.parse("2026-11-30T12:00:00.000Z");

	it("extracts healthy running container metadata", () => {
		const result = deriveSupervisionState(
			{
				RestartCount: 0,
				State: {
					Status: "running",
					Running: true,
					Restarting: false,
					OOMKilled: false,
					ExitCode: 0,
					StartedAt: "2026-11-30T11:50:00.000Z",
				},
				Config: { OpenStdin: true, Tty: true },
				HostConfig: { RestartPolicy: { Name: "unless-stopped" } },
			},
			now,
		);

		expect(result).toEqual({
			status: "running",
			running: true,
			restarting: false,
			restartCount: 0,
			exitCode: 0,
			oomKilled: false,
			restartPolicy: "unless-stopped",
			openStdin: true,
			tty: true,
			crashLooping: false,
			startedAtMs: Date.parse("2026-11-30T11:50:00.000Z"),
		});
	});

	it("flags crash-looping when Restarting is true", () => {
		const result = deriveSupervisionState(
			{
				RestartCount: 1,
				State: {
					Status: "restarting",
					Running: false,
					Restarting: true,
					ExitCode: 1,
				},
			},
			now,
		);

		expect(result?.crashLooping).toBe(true);
		expect(result?.status).toBe("restarting");
		expect(result?.exitCode).toBe(1);
	});

	it("flags crash-looping on high restarts with short uptime or stopped state, but clears once stable", () => {
		const justStarted = deriveSupervisionState(
			{
				RestartCount: 4,
				State: {
					Status: "running",
					Running: true,
					Restarting: false,
					StartedAt: "2026-11-30T11:59:30.000Z",
				},
			},
			now,
		);
		expect(justStarted?.crashLooping).toBe(true);

		const exitedRepeatedly = deriveSupervisionState(
			{
				RestartCount: 3,
				State: {
					Status: "exited",
					Running: false,
					Restarting: false,
					ExitCode: 137,
					OOMKilled: true,
				},
			},
			now,
		);
		expect(exitedRepeatedly?.crashLooping).toBe(true);
		expect(exitedRepeatedly?.oomKilled).toBe(true);

		const stabilized = deriveSupervisionState(
			{
				RestartCount: 4,
				State: {
					Status: "running",
					Running: true,
					Restarting: false,
					StartedAt: "2026-11-30T11:55:00.000Z",
				},
			},
			now,
		);
		expect(stabilized?.crashLooping).toBe(false);
	});

	it("surfaces OpenStdin=false and defaults missing restart policy to no", () => {
		const result = deriveSupervisionState(
			{
				State: { Status: "running", Running: true },
				Config: { OpenStdin: false, Tty: false },
			},
			now,
		);

		expect(result?.openStdin).toBe(false);
		expect(result?.tty).toBe(false);
		expect(result?.restartPolicy).toBe("no");
	});

	it("returns null for non-object inspect payloads", () => {
		expect(deriveSupervisionState(null, now)).toBeNull();
		expect(deriveSupervisionState(undefined, now)).toBeNull();
		expect(deriveSupervisionState([], now)).toBeNull();
		expect(deriveSupervisionState("bad", now)).toBeNull();
	});

	it("defaults to attach when OpenStdin is true and bash otherwise", () => {
		const interactive = deriveSupervisionState(
			{
				State: { Status: "running", Running: true },
				Config: { OpenStdin: true, Tty: true },
			},
			now,
		);
		const standard = deriveSupervisionState(
			{
				State: { Status: "running", Running: true },
				Config: { OpenStdin: false, Tty: false },
			},
			now,
		);

		expect(resolveDefaultTerminalWay(interactive)).toBe("attach");
		expect(resolveDefaultTerminalWay(standard)).toBe("bash");
		expect(resolveDefaultTerminalWay(null)).toBe("bash");
	});

	it("computes remaining delay until crash-loop window clears", () => {
		const recent = deriveSupervisionState(
			{
				RestartCount: 3,
				State: {
					Status: "running",
					Running: true,
					Restarting: false,
					StartedAt: "2026-11-30T11:59:30.000Z",
				},
			},
			now,
		);
		expect(getCrashLoopExpiryDelayMs(recent, now)).toBe(30_000);
		expect(getCrashLoopExpiryDelayMs(recent, now + 30_000)).toBeNull();

		const lowRestarts = deriveSupervisionState(
			{
				RestartCount: 2,
				State: {
					Status: "running",
					Running: true,
					StartedAt: "2026-11-30T11:59:30.000Z",
				},
			},
			now,
		);
		expect(getCrashLoopExpiryDelayMs(lowRestarts, now)).toBeNull();
	});
});
