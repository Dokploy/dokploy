import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/services/destination", () => ({
	findDestinationById: vi.fn(async () => ({
		bucket: "bucket",
		accessKey: "key",
		secretAccessKey: "secret",
		region: "us-east-1",
		endpoint: "https://s3.example.com",
		provider: "AWS",
		additionalFlags: [],
	})),
}));

const { backupVolume } = await import(
	"@dokploy/server/utils/volume-backups/backup"
);

const runWithTarExit = async (tarExit: number, volumeExists = true) => {
	const command = await backupVolume({
		serviceType: "compose",
		volumeName: "data",
		turnOff: false,
		prefix: "",
		appName: "volume-backup",
		destinationId: "destination",
		serviceName: "web",
		compose: { appName: "app", serverId: null },
	} as any);

	// Run the container command on the host with tar stubbed to the given exit code
	const shims = [
		`docker() { if [ "$1" = volume ]; then return ${volumeExists ? 0 : 1}; fi; bash -c "cd() { :; }; tar() { return ${tarExit}; }; \${@: -1}"; }`,
		"rclone() { :; }",
		"rm() { :; }",
	].join("\n");

	return spawnSync("bash", ["-c", `${shims}\n${command}`], {
		encoding: "utf8",
	});
};

describe("backupVolume without turning off the container", () => {
	it("uploads when tar reports files changed while reading", async () => {
		const result = await runWithTarExit(1);

		expect(result.status).toBe(0);
		expect(result.stdout).toContain("Upload to S3 done");
	});

	it("fails without uploading when tar hits a fatal error", async () => {
		const result = await runWithTarExit(2);

		expect(result.status).not.toBe(0);
		expect(result.stdout).not.toContain("Starting upload to S3");
	});

	it("fails without running docker or uploading when the volume does not exist", async () => {
		const result = await runWithTarExit(0, false);

		expect(result.status).not.toBe(0);
		expect(result.stdout).toContain('volume "data" does not exist');
		expect(result.stdout).not.toContain("Volume backup done");
		expect(result.stdout).not.toContain("Starting upload to S3");
	});
});

it("fails before stopping the application when the volume is missing", async () => {
	const command = await backupVolume({
		serviceType: "application",
		volumeName: "missing",
		turnOff: true,
		prefix: "",
		appName: "volume-backup",
		destinationId: "destination",
		application: { appName: "app", serverId: null },
	} as any);
	if (!command) throw new Error("Expected an application backup command");
	const shims = [
		"flock() { :; }",
		'docker() { if [ "$1" = volume ]; then return 1; fi; echo "service command attempted: $*" >&2; }',
		'rclone() { echo "upload attempted" >&2; }',
		'rm() { echo "cleanup: $*" >&2; return 1; }',
	].join("\n");
	const result = spawnSync(
		"bash",
		[
			"-c",
			`${shims}\n${command.replace(/LOCK_PATH=.*$/m, "LOCK_PATH=/dev/null")}`,
		],
		{ encoding: "utf8" },
	);

	expect(result.status).toBe(1);
	expect(result.stdout).toContain('volume "missing" does not exist');
	expect(result.stderr).not.toContain("service command attempted");
	expect(result.stderr).not.toContain("upload attempted");
	expect(result.stderr).toMatch(/cleanup: -f -- .*\/[a-f0-9-]{36}\.tar/);
	expect(result.stderr).not.toContain("*.tar");
});
