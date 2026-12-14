import { spawn, spawnSync } from "node:child_process";
import { createRestartSafeBackupCommand } from "@dokploy/server/utils/volume-backups/backup";
import { describe, expect, it } from "vitest";

const runCommand = (command: string, shell = "bash") =>
	spawnSync(shell, ["-c", command], {
		encoding: "utf8",
	});

const runCommandWithSignal = (
	command: string,
	signal: NodeJS.Signals,
	shell = "bash",
) =>
	new Promise<{ status: number | null; stdout: string }>((resolve, reject) => {
		const child = spawn(shell, ["-c", command], {
			stdio: ["ignore", "pipe", "pipe"],
		});
		let stdout = "";
		let signalSent = false;

		child.stdout.on("data", (chunk: Buffer) => {
			stdout += chunk.toString("utf8");
			if (!signalSent && stdout.includes("backup-started")) {
				signalSent = true;
				child.kill(signal);
			}
		});

		child.on("error", reject);
		child.on("close", (code) => {
			resolve({ status: code, stdout });
		});
	});

const outputLines = (stdout: string) =>
	stdout
		.trim()
		.split("\n")
		.filter((line) => line.length > 0);

describe("createRestartSafeBackupCommand", () => {
	it("restarts the service and preserves the backup error status", () => {
		const result = runCommand(
			createRestartSafeBackupCommand({
				stopCommand: 'echo "stop"',
				backupCommand: 'echo "backup"; exit 23',
				startCommand: 'echo "start"',
				uploadCommand: 'echo "upload"',
			}),
		);

		expect(result.status).toBe(23);
		expect(outputLines(result.stdout)).toEqual(["stop", "backup", "start"]);
	});

	it("preserves the backup error status when the restart also fails", () => {
		const result = runCommand(
			createRestartSafeBackupCommand({
				stopCommand: 'echo "stop"',
				backupCommand: 'echo "backup"; exit 23',
				startCommand: 'echo "start"; exit 17',
				uploadCommand: 'echo "upload"',
			}),
		);

		expect(result.status).toBe(23);
		expect(outputLines(result.stdout)).toEqual([
			"stop",
			"backup",
			"start",
			"Service restart also failed with exit code 17",
		]);
	});

	it("returns the restart error status when the backup succeeds", () => {
		const result = runCommand(
			createRestartSafeBackupCommand({
				stopCommand: 'echo "stop"',
				backupCommand: 'echo "backup"',
				startCommand: 'echo "start"; exit 17',
				uploadCommand: 'echo "upload"',
			}),
		);

		expect(result.status).toBe(17);
		expect(outputLines(result.stdout)).toEqual(["stop", "backup", "start"]);
	});

	it("uploads only after a successful backup and service restart", () => {
		const result = runCommand(
			createRestartSafeBackupCommand({
				stopCommand: 'echo "stop"',
				backupCommand: 'echo "backup"',
				startCommand: 'echo "start"',
				uploadCommand: 'echo "upload"',
			}),
		);

		expect(result.status).toBe(0);
		expect(outputLines(result.stdout)).toEqual([
			"stop",
			"backup",
			"start",
			"upload",
		]);
	});

	it("restarts the service and terminates child processes when terminated by SIGTERM during backup", async () => {
		const result = await runCommandWithSignal(
			createRestartSafeBackupCommand({
				stopCommand: 'echo "stop"',
				backupCommand:
					'echo "backup-started"; sleep 30; echo "backup-finished"',
				startCommand: 'echo "start"',
				uploadCommand: 'echo "upload"',
			}),
			"SIGTERM",
		);

		expect(result.status).toBe(143);
		expect(outputLines(result.stdout)).toEqual([
			"stop",
			"backup-started",
			"start",
		]);
	});

	it("restarts the service and skips upload when interrupted by SIGINT during backup", async () => {
		const result = await runCommandWithSignal(
			createRestartSafeBackupCommand({
				stopCommand: 'echo "stop"',
				backupCommand:
					'echo "backup-started"; sleep 30; echo "backup-finished"',
				startCommand: 'echo "start"',
				uploadCommand: 'echo "upload"',
			}),
			"SIGINT",
		);

		expect(result.status).toBe(130);
		expect(outputLines(result.stdout)).toEqual([
			"stop",
			"backup-started",
			"start",
		]);
	});

	it("works with POSIX sh when terminated by SIGTERM during backup", async () => {
		const result = await runCommandWithSignal(
			createRestartSafeBackupCommand({
				stopCommand: 'echo "stop"',
				backupCommand:
					'echo "backup-started"; sleep 30; echo "backup-finished"',
				startCommand: 'echo "start"',
				uploadCommand: 'echo "upload"',
			}),
			"SIGTERM",
			"sh",
		);

		expect(result.status).toBe(143);
		expect(outputLines(result.stdout)).toEqual([
			"stop",
			"backup-started",
			"start",
		]);
	});

	it("restarts the service when SIGTERM arrives during stopCommand after arming restart", async () => {
		const result = await runCommandWithSignal(
			createRestartSafeBackupCommand({
				stopCommand:
					'ID=container-1; DOKPLOY_VOLUME_NEEDS_RESTART=1; echo "backup-started"; sleep 0.2',
				backupCommand: 'echo "backup"',
				startCommand: 'if [ -n "${ID:-}" ]; then echo "start:$ID"; fi',
				uploadCommand: 'echo "upload"',
			}),
			"SIGTERM",
			"sh",
		);

		expect(result.status).toBe(143);
		expect(outputLines(result.stdout)).toEqual([
			"backup-started",
			"start:container-1",
		]);
	});
});
