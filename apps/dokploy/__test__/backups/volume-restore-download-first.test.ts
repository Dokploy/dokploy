import { spawnSync } from "node:child_process";
import { expect, it, vi } from "vitest";

vi.mock("@dokploy/server/services/destination", () => ({
	findDestinationById: vi.fn(async () => ({
		bucket: "bucket",
		accessKey: "key",
		secretAccessKey: "secret",
		region: "us-east-1",
		endpoint: "https://s3.example.com",
		provider: "AWS",
		additionalFlags: [],
		encryptionKey: "changed-key",
	})),
}));

vi.mock("@dokploy/server/services/application", () => ({
	findApplicationById: vi.fn(async () => ({ appName: "app" })),
}));

const { restoreVolume } = await import(
	"@dokploy/server/utils/volume-backups/restore"
);

it("keeps the existing volume when the backup download fails", async () => {
	const command = await restoreVolume(
		"app-1",
		"destination",
		"data",
		"backup.tar.bin",
		"",
		"application",
	);
	const shims = [
		'docker() { echo "docker $*" >&2; if [ "$1 $2" = "volume ls" ]; then echo data; fi; }',
		"rclone() { return 1; }",
		"mkdir() { :; }",
	].join("\n");
	const result = spawnSync("bash", ["-c", `${shims}\n${command}`], {
		encoding: "utf8",
	});

	expect(result.status).not.toBe(0);
	expect(result.stderr).not.toContain("docker volume rm");
});

it("recreates the replaced volume with its driver, options and labels", async () => {
	const command = await restoreVolume(
		"app-1",
		"destination",
		"data",
		"backup.tar.bin",
		"",
		"application",
	);
	const shims = [
		"docker() {",
		'	echo "docker $*" >&2',
		'	case "$1 $2" in',
		'		"volume ls") echo data ;;',
		"		\"volume inspect\") printf '%s\\n' --driver=local --opt=device=/mnt/data --opt=type=none --label=com.docker.compose.version=2.0 ;;",
		'		"volume create") shift 2; for a in "$@"; do echo "create arg: [$a]" >&2; done ;;',
		"	esac",
		"}",
		"rclone() { :; }",
		"mkdir() { :; }",
	].join("\n");
	const result = spawnSync("bash", ["-c", `${shims}\n${command}`], {
		encoding: "utf8",
	});

	const createArgs = result.stderr
		.split("\n")
		.filter((line) => line.startsWith("create arg: "));
	expect(result.status).toBe(0);
	expect(createArgs).toEqual([
		"create arg: [--driver=local]",
		"create arg: [--opt=device=/mnt/data]",
		"create arg: [--opt=type=none]",
		"create arg: [--label=com.docker.compose.version=2.0]",
		"create arg: [data]",
	]);
});

it("empties the recreated volume before extracting the backup", async () => {
	const command = await restoreVolume(
		"app-1",
		"destination",
		"data",
		"backup.tar.bin",
		"",
		"application",
	);
	const shims = [
		'docker() { echo "docker $*" >&2; if [ "$1 $2" = "volume ls" ]; then echo data; fi; }',
		"rclone() { :; }",
		"mkdir() { :; }",
	].join("\n");
	const result = spawnSync("bash", ["-c", `${shims}\n${command}`], {
		encoding: "utf8",
	});

	const createAt = result.stderr.indexOf("docker volume create");
	const clearAt = result.stderr.indexOf("find /volume_data -mindepth 1");
	const extractAt = result.stderr.indexOf("tar -C /volume_data -xvf");
	expect(result.status).toBe(0);
	expect(clearAt).toBeGreaterThan(createAt);
	expect(extractAt).toBeGreaterThan(clearAt);
});

it("keeps a read-only volume and stops the restore", async () => {
	const command = await restoreVolume(
		"app-1",
		"destination",
		"data",
		"backup.tar.bin",
		"",
		"application",
	);
	const shims = [
		"docker() {",
		'	echo "docker $*" >&2',
		'	case "$1 $2" in',
		'		"volume ls") echo data ;;',
		'		"volume inspect") echo bind,ro ;;',
		"	esac",
		"}",
		"rclone() { :; }",
		"mkdir() { :; }",
	].join("\n");
	const result = spawnSync("bash", ["-c", `${shims}\n${command}`], {
		encoding: "utf8",
	});

	expect(result.status).not.toBe(0);
	expect(result.stderr).not.toContain("docker volume rm");
});
