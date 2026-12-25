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

it.each([
	["compose -p app -f override.yml up -d --build", "ghcr.io/user-b/app:1"],
	[
		"compose -f docker-compose.yml -f override.yml --profile jobs up -d",
		"ghcr.io/user-b/app:1\nghcr.io/user-b/job:1",
	],
	["compose --compatibility up", "ghcr.io/user-a/app:1"],
	["compose run api up", undefined],
	["compose pull && docker compose up -d", undefined],
	["compose up -d && docker compose restart", undefined],
	["stack deploy -c override.yml app", undefined],
])("reads the images of the custom command '%s'", async (command, images) => {
	const appName = `registry-images-${crypto.randomUUID()}`;
	const project = join(paths().COMPOSE_PATH, appName);
	try {
		mkdirSync(join(project, "code"), { recursive: true });
		writeFileSync(
			join(project, "code", "docker-compose.yml"),
			"services:\n  api:\n    image: ghcr.io/user-a/app:1\n",
		);
		writeFileSync(
			join(project, "code", "override.yml"),
			"services:\n  api:\n    image: ghcr.io/user-b/app:1\n  job:\n    image: ghcr.io/user-b/job:1\n    profiles: [jobs]\n",
		);
		const { imagesCommand } = await getComposeDeploymentCommands({
			appName,
			command,
			composeId: "compose",
			name: "api",
			sourceType: "git",
			composeType: command.startsWith("stack") ? "stack" : "docker-compose",
			composePath: "docker-compose.yml",
			mounts: [],
			domains: [],
			env: "",
			environment: {
				environmentId: "env",
				projectId: "project",
				name: "dev",
				env: "",
				project: { organizationId: "org", name: "demo", env: "" },
			},
		} as unknown as ComposeNested);
		expect(
			imagesCommand &&
				execSync(imagesCommand, { encoding: "utf8" })
					.trim()
					.split("\n")
					.sort()
					.join("\n"),
		).toBe(images);
	} finally {
		rmSync(project, { recursive: true, force: true });
	}
});
