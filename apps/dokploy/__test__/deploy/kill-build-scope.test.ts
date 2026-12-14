import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/utils/process/execAsync", async () => {
	const actual = await vi.importActual<
		typeof import("@dokploy/server/utils/process/execAsync")
	>("@dokploy/server/utils/process/execAsync");
	return { ...actual, execAsync: vi.fn(), execAsyncRemote: vi.fn() };
});

import { execAsync } from "@dokploy/server/utils/process/execAsync";
import { killDockerBuild } from "@/server/queues/queueSetup";

const signalledBy = (command: string, processCommandLine: string) => {
	const pattern = command.match(/pkill\s+-2\s+-f\s+'([^']+)'/)?.[1];
	if (!pattern) return false;
	return new RegExp(pattern).test(processCommandLine);
};

const lastCommand = () => vi.mocked(execAsync).mock.calls.at(-1)?.[0] as string;

describe("killDockerBuild", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(execAsync).mockResolvedValue({ stdout: "", stderr: "" } as never);
	});

	it("only signals the build of the given application", async () => {
		await killDockerBuild("application", "my-app-a1b2c3", null);

		expect(
			signalledBy(
				lastCommand(),
				"docker build -t my-app-a1b2c3 -f Dockerfile .",
			),
		).toBe(true);
		expect(
			signalledBy(
				lastCommand(),
				"docker build -t my-app-a1b2c34 -f Dockerfile .",
			),
		).toBe(false);
		expect(
			signalledBy(
				lastCommand(),
				"docker build -t other-team-app-x1y2z3 -f Dockerfile .",
			),
		).toBe(false);
		expect(
			signalledBy(
				lastCommand(),
				"docker build -t worker-d4e5f6 -f Dockerfile . --build-arg UPSTREAM=my-app-a1b2c3",
			),
		).toBe(false);
		expect(
			signalledBy(
				lastCommand(),
				"docker buildx build --builder railpack-my-app-a1b2c3-k9j8h7 -f /plan.json --output type=docker,name=my-app-a1b2c3 /code",
			),
		).toBe(true);
	});

	it("only signals the deployment of the given compose stack", async () => {
		await killDockerBuild("compose", "my-stack-a1b2c3", null);

		expect(
			signalledBy(
				lastCommand(),
				"docker compose -p my-stack-a1b2c3 up -d --build --remove-orphans",
			),
		).toBe(true);
		expect(
			signalledBy(
				lastCommand(),
				"docker compose -p other-team-stack-a1b2c3 up -d --build --remove-orphans",
			),
		).toBe(false);
		expect(
			signalledBy(
				lastCommand(),
				"docker compose --project-name my-stack-a1b2c3 up --build",
			),
		).toBe(true);
		expect(
			signalledBy(
				lastCommand(),
				"docker compose --project-name=my-stack-a1b2c3 up --build",
			),
		).toBe(true);
	});
});
