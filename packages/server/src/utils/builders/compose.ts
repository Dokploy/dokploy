import { dirname, join } from "node:path";
import { paths } from "@dokploy/server/constants";
import type { InferResultType } from "@dokploy/server/types/with";
import boxen from "boxen";
import { quote } from "shell-quote";
import type { ReplicaOverride } from "../../services/scaling/compose-overrides";
import {
	composeProjectDirectory,
	getWriteComposeSnapshotCommand,
} from "../../services/scaling/compose-snapshot";
import {
	getStackBlueGreenScript,
	stackBlueGreenIneligibility,
} from "../docker/blue-green-stack";
import { renderDomainsToCompose } from "../docker/domain";
import {
	encodeBase64,
	getEnvironmentVariablesObject,
	prepareEnvironmentVariables,
	prepareEnvironmentVariablesForFile,
} from "../docker/utils";
import { getWriteStackTransportCommand } from "../traefik/vip-transport";
import { withResolvedVaultRefs } from "../vault";

export type ComposeNested = InferResultType<
	"compose",
	{ environment: { with: { project: true } }; mounts: true; domains: true }
>;

export const getBuildComposeCommand = async (
	rawCompose: ComposeNested,
	replicaOverrides: ReplicaOverride[] = [],
) => {
	const compose = await withResolvedVaultRefs(rawCompose);
	const { COMPOSE_PATH } = paths(!!compose.serverId);
	const { sourceType, appName, mounts, composeType, domains } = compose;
	const projectPath = join(COMPOSE_PATH, compose.appName, "code");
	const command = createCommand(
		compose,
		mounts.length > 0 ? projectPath : undefined,
	);
	const envCommand = compose.createEnvFile
		? getCreateEnvFileCommand(compose)
		: "";
	const exportEnvCommand = getExportEnvCommand(compose);

	const { command: newCompose, spec: composeSpec } =
		await renderDomainsToCompose(compose, domains, replicaOverrides);
	const snapshotCommand = getWriteComposeSnapshotCommand(
		compose,
		mounts.length > 0,
	);
	const transportCommand =
		composeType === "stack" && domains.some((domain) => domain.enabled)
			? getWriteStackTransportCommand(compose.serverId)
			: "";
	const plainDeploy = `env -i PATH="$PATH" HOME="$HOME" ${exportEnvCommand} docker ${command.split(" ").join(" ")} 2>&1 || { echo "Error: ❌ Docker command failed"; exit 1; }`;
	let deployCommand = plainDeploy;
	if (composeType === "stack" && compose.blueGreenEnabled) {
		const reason = compose.command
			? "the stack uses a custom command"
			: composeSpec
				? stackBlueGreenIneligibility(composeSpec)
				: "the compose file could not be read";
		if (!reason && composeSpec) {
			deployCommand = getStackBlueGreenScript({
				appName,
				composeFile:
					sourceType === "raw" ? "docker-compose.yml" : compose.composePath,
				exportEnv: exportEnvCommand,
				spec: composeSpec,
			});
		} else {
			deployCommand = `echo ${quote([`Blue/green skipped: ${reason}. Deploying with a rolling update.`])}
${plainDeploy}`;
		}
	}
	const logContent = `
App Name: ${appName}
Build Compose 🐳
Detected: ${mounts.length} mounts 📂
Command: docker ${command}
Source Type: docker ${sourceType} ✅
Compose Type: ${composeType} ✅`;

	const logBox = boxen(logContent, {
		padding: {
			left: 1,
			right: 1,
			bottom: 1,
		},
		width: 80,
		borderStyle: "double",
	});

	const bashCommand = `
	set -e
	{
		echo ${quote([logBox])};

		${newCompose}

		${envCommand}

		cd ${quote([projectPath])};

		${transportCommand}
		${compose.isolatedDeployment ? `docker network inspect ${compose.appName} >/dev/null 2>&1 || docker network create ${compose.composeType === "stack" ? "--driver overlay" : ""} --attachable ${compose.appName}` : ""}
		${deployCommand}
		${compose.isolatedDeployment ? `docker network connect ${compose.appName} $(docker ps --filter "name=dokploy-traefik" -q) >/dev/null 2>&1` : ""}
		${snapshotCommand}
		${compose.isolatedDeployment ? "" : getDokployNetworkConflictCommand(compose.appName)}

		echo "Docker Compose Deployed: ✅";
	} || {
		echo "Error: ❌ Script execution failed";
		exit 1
	}
	`;

	return bashCommand;
};

const CONTAINER_FORMAT = `{{.Label "com.docker.compose.project"}}{{.Label "com.docker.stack.namespace"}}|{{.Label "com.docker.compose.service"}}|{{.Label "com.docker.swarm.service.name"}}|{{.Networks}}`;

const SERVICE_FORMAT = `{{index .Spec.Labels "com.docker.stack.namespace"}}||{{.Spec.Name}}|{{range .Spec.TaskTemplate.Networks}}{{.Target}},{{end}}|{{if .Spec.Mode.Replicated}}{{.Spec.Mode.Replicated.Replicas}}{{end}}`;

const CONFLICT_AWK = String.raw`BEGIN { FS = "|" }
$1 != "" {
	s = $2
	if (s == "" && index($3, $1 "_") == 1) s = substr($3, length($1) + 2)
	if (s == "" || $5 == "0") next
	svc[$1, s] = 1
	if ((index("," $4 ",", ",dokploy-network,") || (net != "" && index("," $4 ",", "," net ","))) && !svcOn[$1, s]++) onCount[$1]++
}
END {
	for (key in svc) {
		split(key, pk, SUBSEP); p = pk[1]; s = pk[2]
		if (p == app || !((app, s) in svc) || warned[s]) continue
		if ((svcOn[p, s] && onCount[app] - (svcOn[app, s] > 0) > 0) || (svcOn[app, s] && onCount[p] - (svcOn[p, s] > 0) > 0)) {
			warned[s] = 1
			print "⚠️ Warning: another app on dokploy-network also has a service called \"" s "\", so calls to \"" s "\" can reach the wrong app. Enable Isolated Deployment or rename the service."
		}
	}
}`;

export const getDokployNetworkConflictCommand = (appName: string) =>
	`{ docker ps --format '${CONTAINER_FORMAT}'; docker service inspect --format '${SERVICE_FORMAT}' $(docker service ls -q); } 2>/dev/null | awk -v ${quote([`app=${appName}`])} -v net="$(docker network inspect --format '{{.Id}}' dokploy-network 2>/dev/null)" '${CONFLICT_AWK}' || true;`;

// Shell control characters that must never appear in a user-provided compose
// command: they would let it break out of the `docker ${command}` invocation
// into arbitrary host commands. A normal docker compose CLI line never needs them.
// Removed '&' from the blocklist to allow '&&' chaining
const UNSAFE_COMPOSE_COMMAND = /[;|`$(){}<>\n\\]/;

const sanitizeCommand = (command: string) => {
	const sanitizedCommand = command.trim();

	if (UNSAFE_COMPOSE_COMMAND.test(sanitizedCommand)) {
		throw new Error(
			"Invalid characters in compose command: shell control characters are not allowed",
		);
	}

	if (sanitizedCommand.includes("&")) {
		// Block single '&' (e.g., backgrounding tasks) or malformed chains like '&&&'
		if (
			/(?<!&)&(?!&)/.test(sanitizedCommand) ||
			sanitizedCommand.includes("&&&")
		) {
			throw new Error("Single '&' is not allowed. Use '&&' for chaining.");
		}

		// Split by '&&' and check that every chained command (skipping the first one) is safe
		const chains = sanitizedCommand.split("&&").map((cmd) => cmd.trim());
		const isSafeChain = chains
			.slice(1)
			.every(
				(cmd) =>
					cmd.startsWith("docker compose ") ||
					cmd.startsWith("docker-compose "),
			);

		if (!isSafeChain) {
			throw new Error(
				"Chained commands must strictly start with 'docker compose '",
			);
		}
	}

	const parts = sanitizedCommand.split(/\s+/);
	const restCommand = parts.map((arg) => arg.replace(/^"(.*)"$/, "$1"));

	return restCommand.join(" ");
};

export const createCommand = (
	compose: ComposeNested,
	projectPath?: string,
	{ build = true }: { build?: boolean } = {},
) => {
	const { composeType, appName, sourceType } = compose;
	if (compose.command?.trim()) {
		return `${sanitizeCommand(compose.command)}`;
	}

	const path =
		sourceType === "raw" ? "docker-compose.yml" : compose.composePath;
	let command = "";

	if (composeType === "docker-compose") {
		const projectDirectoryFlag = projectPath
			? `--project-directory ${quote([projectPath])} `
			: "";
		const envFileFlag = compose.createEnvFile
			? `--env-file ${quote([join(dirname(compose.composePath || "docker-compose.yml"), ".env").replace(/\\/g, "/")])} `
			: "";
		const buildFlags = build
			? ` --build --remove-orphans${compose.pullImages ? " --pull always" : ""}`
			: "";
		command = `compose -p ${quote([appName])} ${projectDirectoryFlag}${envFileFlag}-f ${quote([path])} up -d${buildFlags}`;
	} else if (composeType === "stack") {
		command = `stack deploy -c ${quote([path])} ${quote([appName])} --prune --with-registry-auth`;
	}

	return command;
};

export type DeployedComposeConfig = {
	configFiles: string[];
	workingDir: string;
	envFiles: string[];
};

export const getDeployedComposeConfigCommand = (appName: string) =>
	`docker ps -a --filter ${quote([`label=com.docker.compose.project=${appName}`])} --format ${quote(['{{.Label "com.docker.compose.project.config_files"}}\t{{.Label "com.docker.compose.project.working_dir"}}\t{{.Label "com.docker.compose.project.environment_file"}}'])}`;

// `docker ps` lists the newest container first, which carries the files of the latest deploy.
export const parseDeployedComposeConfig = (
	stdout: string,
): DeployedComposeConfig | null => {
	const line = stdout.split("\n").find((l) => l !== "");
	if (line === undefined) return null;
	const [configFiles = "", workingDir = "", envFiles = ""] = line.split("\t");
	const list = (value: string) =>
		value
			.split(",")
			.map((v) => v.trim())
			.filter(Boolean);
	return {
		configFiles: list(configFiles),
		workingDir: workingDir.trim(),
		envFiles: list(envFiles),
	};
};

export const getStartComposeCommand = (
	compose: ComposeNested,
	deployed: DeployedComposeConfig | null,
) => {
	const { COMPOSE_PATH } = paths(!!compose.serverId);
	const projectPath = join(COMPOSE_PATH, compose.appName, "code");
	const appName = quote([compose.appName]);

	const startCommand = `env -i PATH="$PATH" docker compose -p ${appName} start`;

	let command: string;
	if (!deployed) {
		command = `env -i PATH="$PATH" HOME="$HOME" docker ${createCommand(
			compose,
			compose.mounts.length > 0 ? projectPath : undefined,
			{ build: false },
		)}`;
	} else if (deployed.configFiles.length > 0 && deployed.workingDir) {
		const files = deployed.configFiles.map((f) => `-f ${quote([f])}`);
		const envFiles = deployed.envFiles.map((f) => `--env-file ${quote([f])}`);
		// Fetching services rewrites the code directory (and drops the generated .env),
		// so only read the deployed files if they are all still there.
		const filesExist = [
			`[ -d ${quote([deployed.workingDir])} ]`,
			...[...deployed.configFiles, ...deployed.envFiles].map(
				(f) => `[ -f ${quote([f])} ]`,
			),
		].join(" && ");
		command = `if ${filesExist}; then
	env -i PATH="$PATH" HOME="$HOME" docker compose -p ${appName} --project-directory ${quote([deployed.workingDir])} ${[...files, ...envFiles].join(" ")} up -d --no-recreate
else
	${startCommand}
fi`;
	} else {
		command = startCommand;
	}

	return `set -e
cd ${quote([projectPath])}
${compose.isolatedDeployment ? `docker network inspect ${appName} >/dev/null 2>&1 || docker network create --attachable ${appName} >/dev/null` : ""}
${command}
${compose.isolatedDeployment ? `docker network connect ${appName} $(docker ps --filter "name=dokploy-traefik" -q) >/dev/null 2>&1 || true` : ""}`;
};

export const getCreateEnvFileCommand = (compose: ComposeNested) => {
	const { COMPOSE_PATH } = paths(!!compose.serverId);
	const { env, composePath, appName } = compose;
	const composeFilePath =
		join(COMPOSE_PATH, appName, "code", composePath) ||
		join(COMPOSE_PATH, appName, "code", "docker-compose.yml");

	const envFilePath = join(dirname(composeFilePath), ".env");

	let envContent = `APP_NAME=${appName}\n`;
	envContent += `COMPOSE_PROJECT_NAME=${appName}\n`;
	envContent += env || "";
	if (!envContent.includes("DOCKER_CONFIG")) {
		envContent += "\nDOCKER_CONFIG=/root/.docker";
	}

	if (compose.randomize) {
		envContent += `\nCOMPOSE_PREFIX=${compose.suffix}`;
	}

	const envFileContent = (
		compose.composeType === "stack"
			? prepareEnvironmentVariables(
					envContent,
					compose.environment.project.env,
					compose.environment.env,
				)
			: prepareEnvironmentVariablesForFile(
					envContent,
					compose.environment.project.env,
					compose.environment.env,
				)
	).join("\n");

	const encodedContent = encodeBase64(envFileContent);
	return `
touch ${quote([envFilePath])};
echo "${encodedContent}" | base64 -d > ${quote([envFilePath])};
	`;
};

/**
 * Start for a Stack. When stopped, its services are scaled down to 0,
 * so Start deploys them again from the snapshot of the last successful deploy,
 * with the compose's current environment, as a deploy passes it. The file goes
 * in on stdin from the directory the deployed file was in, so relative paths
 * in it resolve as they did at deploy.
 */
export const getStartStackCommand = async (
	rawCompose: ComposeNested,
	snapshotFile: string,
) => {
	const compose = await withResolvedVaultRefs(rawCompose);
	const { appName, isolatedDeployment } = compose;
	const network = quote([appName]);
	return `set -e
cd ${quote([composeProjectDirectory(compose, false)])}
${isolatedDeployment ? `docker network inspect ${network} >/dev/null 2>&1 || docker network create --driver overlay --attachable ${network}` : ""}
env -i PATH="$PATH" HOME="$HOME" ${getExportEnvCommand(compose)} docker stack deploy -c - ${quote([appName])} --prune --with-registry-auth < ${quote([snapshotFile])}
${isolatedDeployment ? `docker network connect ${network} $(docker ps --filter "name=dokploy-traefik" -q) >/dev/null 2>&1 || true` : ""}`;
};

const getExportEnvCommand = (compose: ComposeNested) => {
	if (compose.composeType !== "stack") return "";

	const envVars = getEnvironmentVariablesObject(
		compose.env,
		compose.environment.project.env,
		compose.environment.env,
	);
	const exports = Object.entries(envVars)
		.map(([key, value]) => `${key}=${quote([value])}`)
		.join(" ");

	return exports ? `${exports}` : "";
};
