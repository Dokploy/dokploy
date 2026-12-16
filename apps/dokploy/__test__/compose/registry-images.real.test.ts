import { execSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { paths } from "@dokploy/server/constants";
import {
	type ComposeNested,
	getComposeDeploymentCommands,
} from "@dokploy/server/utils/builders/compose";
import { expect, it } from "vitest";

// Compose can resolve image names without pulling them or connecting to a daemon.
it.each(["raw", "git"])(
	"resolves %s images with the deployment environment",
	async (sourceType) => {
		const { COMPOSE_PATH } = paths();
		const appName = `registry-images-${crypto.randomUUID()}`;
		const project = join(COMPOSE_PATH, appName);
		const composePath =
			sourceType === "raw" ? "docker-compose.yml" : "deploy/compose.yml";
		const composeFile =
			"services:\n  api:\n    image: ghcr.io/${TEAM}/api:latest\n";
		try {
			const file = join(project, "code", composePath);
			mkdirSync(dirname(file), { recursive: true });
			if (sourceType === "git") writeFileSync(file, composeFile);
			const { imagesCommand } = await getComposeDeploymentCommands({
				appName,
				composeId: "compose",
				name: "api",
				sourceType,
				composeType: "docker-compose",
				composePath,
				composeFile,
				mounts: [],
				domains: [],
				createEnvFile: true,
				env: "TEAM=user-a",
				environment: {
					environmentId: "env",
					projectId: "project",
					name: "dev",
					env: "",
					project: { organizationId: "org", name: "demo", env: "" },
				},
			} as unknown as ComposeNested);
			if (!imagesCommand) throw new Error("Missing Compose images command");
			expect(execSync(imagesCommand, { encoding: "utf8" }).trim()).toBe(
				"ghcr.io/user-a/api:latest",
			);
		} finally {
			rmSync(project, { recursive: true, force: true });
		}
	},
);
