import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createCommand,
	getStackForceUpdateCommand,
} from "@dokploy/server/utils/builders/compose";
import { afterEach, describe, expect, it } from "vitest";

const base = {
	composeType: "stack" as const,
	appName: "my-stack",
	sourceType: "github" as const,
	composePath: "./docker-compose.yml",
	command: "",
};

const dockerEnv = 'env -i PATH="$PATH" HOME="$HOME" DOCKER_CONFIG="/custom"';

// Git Bash on Windows needs /c/... paths inside PATH.
const toBashPath = (path: string) =>
	process.platform === "win32"
		? path
				.replace(
					/^([A-Za-z]):/,
					(_, drive: string) => `/${drive.toLowerCase()}`,
				)
				.replaceAll("\\", "/")
		: path;

let shimDir: string | undefined;

afterEach(() => {
	if (shimDir) rmSync(shimDir, { recursive: true, force: true });
	shimDir = undefined;
});

// Runs the generated command the way the deploy script does: inside a group on the
// left of `||`, where bash ignores `set -e`.
const runInDeployGroup = (
	failingService?: string,
	{
		hangingService,
		timeoutSeconds,
	}: { hangingService?: string; timeoutSeconds?: number } = {},
) => {
	shimDir = mkdtempSync(join(tmpdir(), "stack-force-update-"));
	const log = join(shimDir, "calls.log");
	const docker = join(shimDir, "docker");
	writeFileSync(
		docker,
		`#!/bin/bash
echo "DOCKER_CONFIG=$DOCKER_CONFIG $*" >> "${toBashPath(log)}"
if [ "$1" = "stack" ]; then printf 'my-stack_web\\nmy-stack_worker\\n'; exit 0; fi
if [ "$1 $2" = "service update" ] && [ "\${@: -1}" = "${failingService ?? ""}" ]; then exit 1; fi
if [ "$1 $2" = "service update" ] && [ "\${@: -1}" = "${hangingService ?? ""}" ]; then sleep 30; fi
exit 0
`,
	);
	chmodSync(docker, 0o755);
	const script = `set -e
{
	${getStackForceUpdateCommand(base, dockerEnv, timeoutSeconds)}
	echo "Docker Compose Deployed: ✅"
} || {
	echo "Error: ❌ Script execution failed"
	exit 1
}`;
	const result = spawnSync(
		"bash",
		["-c", `export PATH="${toBashPath(shimDir)}:$PATH"\n${script}`],
		{
			encoding: "utf8",
		},
	);
	const calls = spawnSync("bash", ["-c", `cat "${toBashPath(log)}"`], {
		encoding: "utf8",
	}).stdout;
	return { status: result.status, stdout: result.stdout, calls };
};

describe("stack force update", () => {
	it("updates every service of the stack with the deploy environment", () => {
		const cmd = getStackForceUpdateCommand(base, dockerEnv);

		expect(cmd).toContain(
			`${dockerEnv} docker stack services --format '{{.Name}}' my-stack`,
		);
		expect(cmd).toContain(
			`timeout -s KILL 900 ${dockerEnv} docker service update --force --with-registry-auth "$stack_service"`,
		);
	});

	it("quotes the stack name", () => {
		const cmd = getStackForceUpdateCommand(
			{ ...base, appName: "a b;c" },
			dockerEnv,
		);

		expect(cmd).toContain("'a b;c'");
	});

	it("is empty for docker-compose deployments", () => {
		expect(
			getStackForceUpdateCommand(
				{ ...base, composeType: "docker-compose" },
				dockerEnv,
			),
		).toBe("");
	});

	it("is empty when a custom command is set", () => {
		expect(
			getStackForceUpdateCommand(
				{ ...base, command: "stack deploy -c x y" },
				dockerEnv,
			),
		).toBe("");
	});

	it("leaves the stack deploy command itself unchanged", () => {
		expect(createCommand(base as any)).toBe(
			"stack deploy -c ./docker-compose.yml my-stack --prune --with-registry-auth",
		);
	});

	it("restarts every service and passes the deploy's DOCKER_CONFIG", () => {
		const { status, stdout, calls } = runInDeployGroup();

		expect(status).toBe(0);
		expect(stdout).toContain("Docker Compose Deployed");
		expect(calls).toContain(
			"DOCKER_CONFIG=/custom service update --force --with-registry-auth my-stack_web",
		);
		expect(calls).toContain(
			"DOCKER_CONFIG=/custom service update --force --with-registry-auth my-stack_worker",
		);
	});

	it("fails the deployment when a service update fails", () => {
		const { status, stdout } = runInDeployGroup("my-stack_web");

		expect(status).not.toBe(0);
		expect(stdout).toContain("Failed to restart service my-stack_web");
		expect(stdout).not.toContain("Docker Compose Deployed");
	});

	it("fails the deployment instead of waiting forever on a service that never converges", () => {
		const started = Date.now();
		const { status, stdout, calls } = runInDeployGroup(undefined, {
			hangingService: "my-stack_web",
			timeoutSeconds: 1,
		});

		expect(Date.now() - started).toBeLessThan(15_000);
		expect(status).not.toBe(0);
		expect(stdout).toContain("did not converge within 1 min");
		expect(stdout).not.toContain("Docker Compose Deployed");
		expect(calls).not.toContain("my-stack_worker");
	});
});
