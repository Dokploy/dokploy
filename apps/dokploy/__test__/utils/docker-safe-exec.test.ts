import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { cleanupAll, dockerSafeExec } from "@dokploy/server/utils/docker/utils";
import { execAsync } from "@dokploy/server/utils/process/execAsync";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let binDir: string;

beforeEach(() => {
	binDir = mkdtempSync(path.join(tmpdir(), "fake-docker-"));
	writeFileSync(path.join(binDir, "ps"), "#!/bin/sh\n");
	writeFileSync(
		path.join(binDir, "docker"),
		`#!/bin/sh
case "$*" in
	"container inspect"*) echo true ;;
	"image prune"*) echo "Error response from daemon: a prune operation is already running" >&2; exit 1 ;;
esac
`,
	);
	chmodSync(path.join(binDir, "ps"), 0o755);
	chmodSync(path.join(binDir, "docker"), 0o755);
	vi.stubEnv("PATH", `${binDir}:${process.env.PATH}`);
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(binDir, { recursive: true, force: true });
});

describe("dockerSafeExec", () => {
	it("fails when the wrapped command fails", async () => {
		await expect(execAsync(dockerSafeExec("false"))).rejects.toThrow();
		await expect(execAsync(dockerSafeExec("true"))).resolves.toBeDefined();
	});

	it("lets cleanupAll report the prune steps that failed", async () => {
		await expect(cleanupAll()).resolves.toEqual(["images"]);
	});
});
