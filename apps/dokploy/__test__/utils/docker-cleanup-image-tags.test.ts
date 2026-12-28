import { spawnSync } from "node:child_process";
import {
	chmodSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { execAsync } = vi.hoisted(() => ({ execAsync: vi.fn() }));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync,
	execAsyncRemote: vi.fn(),
}));

import {
	cleanupAllBackground,
	cleanupImages,
	cleanupSystem,
} from "@dokploy/server/utils/docker/utils";

let binDir: string;

// Fake `docker` with one container running `sha256:used`; a prune replaces the tag list with `afterPrune`.
const runCleanup = (
	script: string,
	before: string[],
	afterPrune: string[],
	pruneStatus = 0,
) => {
	const tags = path.join(binDir, "tags");
	const pruned = path.join(binDir, "pruned");
	writeFileSync(tags, `${before.join("\n")}\n`);
	writeFileSync(pruned, `${afterPrune.join("\n")}\n`);
	writeFileSync(
		path.join(binDir, "docker"),
		`#!/bin/sh
case "$1 $2" in
	"images "*) cat "${tags}" ;;
	"image prune"|"system prune") cat "${pruned}" > "${tags}"; exit ${pruneStatus} ;;
	"image inspect") grep -q " $3$" "${tags}" ;;
	"ps "*) echo container1 ;;
	"inspect "*) echo sha256:used ;;
	"tag "*) echo "$2 $3" >> "${tags}" ;;
esac
`,
	);
	writeFileSync(path.join(binDir, "ps"), "#!/bin/sh\n");
	chmodSync(path.join(binDir, "docker"), 0o755);
	chmodSync(path.join(binDir, "ps"), 0o755);
	const { status } = spawnSync("sh", ["-c", script], {
		env: { ...process.env, PATH: `${binDir}:${process.env.PATH}` },
	});
	return {
		status,
		tags: readFileSync(tags, "utf8").trim().split("\n").filter(Boolean),
	};
};

describe.each([
	["cleanupImages", cleanupImages],
	["cleanupSystem", cleanupSystem],
])("%s keeps the tags of images used by containers", (_, cleanup) => {
	let script: string;

	beforeEach(async () => {
		binDir = mkdtempSync(path.join(tmpdir(), "fake-docker-"));
		execAsync.mockClear();
		await cleanup();
		script = execAsync.mock.calls[0]![0];
	});

	afterEach(() => {
		rmSync(binDir, { recursive: true, force: true });
	});

	it("restores a pruned tag of an in-use image, but not of an unused one", () => {
		const staging = "sha256:used app-staging:latest";
		const production = "sha256:used localhost:5000/team/app-production:latest";
		const { tags } = runCleanup(
			script,
			[staging, production, "sha256:unused old-app:latest"],
			[staging],
		);
		expect(tags).toEqual([staging, production]);
	});

	it("does not overwrite a tag that a deployment moved during the prune", () => {
		const moved = "sha256:new app-production:latest";
		const { tags } = runCleanup(
			script,
			["sha256:used app-production:latest"],
			[moved],
		);
		expect(tags).toEqual([moved]);
	});

	it("restores tags and keeps the exit status when the prune fails", () => {
		const production = "sha256:used app-production:latest";
		const { status, tags } = runCleanup(
			script.replace('echo "Execution completed."', ""),
			[production],
			[],
			3,
		);
		expect(tags).toEqual([production]);
		expect(status).toBe(3);
	});
});

it("cleanupAllBackground runs one cleanup at a time", async () => {
	let finishFirst = () => {};
	execAsync.mockClear();
	execAsync.mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				finishFirst = resolve;
			}),
	);

	await cleanupAllBackground();
	expect(execAsync).toHaveBeenCalledTimes(1);

	finishFirst();
	await vi.waitFor(() => expect(execAsync).toHaveBeenCalledTimes(4));
});
