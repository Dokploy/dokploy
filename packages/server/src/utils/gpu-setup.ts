import { existsSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { quote } from "shell-quote";
import { execAsync, execAsyncRemote, sleep } from "../utils/process/execAsync";

export type GpuSchedulingMode = "uuid" | "count";
export type GpuToolkitPackageManager = "apt" | "dnf" | "yum";

export interface GpuToolkitInstallSupport {
	supported: boolean;
	packageManager?: GpuToolkitPackageManager;
	distro?: string;
	reason?: string;
}

export interface GPUDevice {
	index: number;
	uuid?: string;
	model?: string;
	memory?: string;
	utilization?: string;
	memoryUsed?: string;
}

export interface GPUInfo {
	driverInstalled: boolean;
	driverVersion?: string;
	gpuModel?: string;
	runtimeInstalled: boolean;
	runtimeConfigured: boolean;
	toolkitInstall: GpuToolkitInstallSupport;
	cudaSupport: boolean;
	cudaVersion?: string;
	memoryInfo?: string;
	availableGPUs: number;
	gpus: GPUDevice[];
	swarmEnabled: boolean;
	gpuResources: number;
	gpuSchedulingMode: GpuSchedulingMode | "none";
	errors: string[];
}

export interface GPUToolkitInstallResult {
	installed: boolean;
	alreadyInstalled: boolean;
	packageManager?: GpuToolkitPackageManager;
	distro?: string;
}

export interface GpuToolkitUpdateInfo {
	supported: boolean;
	updateAvailable: boolean;
	packageManager?: GpuToolkitPackageManager;
	distro?: string;
	installedVersion?: string;
	availableVersion?: string;
	reason?: string;
}

export interface GPUToolkitUpdateResult {
	updated: boolean;
	alreadyUpToDate: boolean;
	packageManager?: GpuToolkitPackageManager;
	distro?: string;
}

export interface GPUSetupResult {
	changed: boolean;
	restartScheduled: boolean;
	restartRequired: boolean;
	backupDirectory?: string;
	gpuSchedulingMode: GpuSchedulingMode;
}

export interface GPURestoreResult {
	restored: boolean;
	restartScheduled: boolean;
	restartRequired: boolean;
	backupDirectory: string;
}

interface FileSnapshot {
	exists: boolean;
	content: string;
}

const DAEMON_JSON_PATH = "/etc/docker/daemon.json";
const NVIDIA_CONFIG_PATH = "/etc/nvidia-container-runtime/config.toml";
const BACKUP_ROOT = "/var/backups/dokploy";
const BACKUP_PREFIX = "gpu-setup-";
const MAX_GPU_BACKUPS = 10;
const GPU_RESOURCE_KIND = "GPU";
const SWARM_RESOURCE_LINE = 'swarm-resource = "DOCKER_RESOURCE_GPU"';
const FILE_PRESENT_MARKER = "__DOKPLOY_FILE_PRESENT__";
const FILE_MISSING_MARKER = "__DOKPLOY_FILE_MISSING__";
const HOST_HELPER_IMAGE =
	"alpine@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e";
const BACKUP_DIRECTORY_PATTERN =
	/^\/var\/backups\/dokploy\/gpu-setup-[A-Za-z0-9._-]+$/;
const TOOLKIT_INSTALL_DOCS_URL =
	"https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html";
const TOOLKIT_INSTALL_PROBE_COMMAND = [
	"if [ -r /etc/os-release ]; then",
	"  . /etc/os-release 2>/dev/null || true",
	"  printf 'ID=%s\\n' \"${ID:-}\"",
	"  printf 'ID_LIKE=%s\\n' \"${ID_LIKE:-}\"",
	"  printf 'VERSION_ID=%s\\n' \"${VERSION_ID:-}\"",
	"fi",
	"for pm in apt-get dnf yum; do",
	'  command -v "$pm" >/dev/null 2>&1 && printf \'PM=%s\\n\' "$pm"',
	"done",
	"exit 0",
].join("\n");

const TOOLKIT_APT_UPDATE_PROBE_COMMAND = [
	"export LC_ALL=C",
	"installed=$(dpkg-query -W -f='${Version}' nvidia-container-toolkit 2>/dev/null || true)",
	"candidate=$(apt-cache policy nvidia-container-toolkit 2>/dev/null | awk '/Candidate:/{print $2; exit}')",
	"update=no",
	'if [ -n "$installed" ] && [ -n "$candidate" ] && [ "$candidate" != "(none)" ] && dpkg --compare-versions "$candidate" gt "$installed" 2>/dev/null; then',
	"  update=yes",
	"fi",
	"printf 'INSTALLED=%s\\n' \"$installed\"",
	"printf 'AVAILABLE=%s\\n' \"$candidate\"",
	"printf 'UPDATE=%s\\n' \"$update\"",
].join("\n");

const toolkitRpmUpdateProbeCommand = (packageManager: "dnf" | "yum"): string =>
	[
		"installed=$(rpm -q --qf '%{VERSION}-%{RELEASE}' nvidia-container-toolkit 2>/dev/null || true)",
		`code=0; output=$(${packageManager} -q --cacheonly check-update nvidia-container-toolkit 2>/dev/null) || code=$?`,
		"printf 'INSTALLED=%s\\n' \"$installed\"",
		"printf 'CHECK_EXIT=%s\\n' \"$code\"",
		"printf 'CHECK_OUTPUT_BEGIN\\n%s\\nCHECK_OUTPUT_END\\n' \"$output\"",
	].join("\n");

const isRunningInContainer = (): boolean => {
	if (
		existsSync("/.dockerenv") ||
		process.env.KUBERNETES_SERVICE_HOST ||
		process.env.container
	) {
		return true;
	}
	try {
		const cgroup = readFileSync("/proc/1/cgroup", "utf8");
		return /(docker|kubepods|containerd|lxc)/i.test(cgroup);
	} catch {
		return false;
	}
};

export const buildContainerHostCommand = (command: string): string =>
	quote([
		"docker",
		"run",
		"--rm",
		"--network=host",
		"--privileged",
		"--pid=host",
		HOST_HELPER_IMAGE,
		"nsenter",
		"-t",
		"1",
		"-m",
		"-u",
		"-i",
		"-n",
		"-p",
		"--",
		"sh",
		"-c",
		command,
	]);

export const buildRootShellCommand = (script: string): string => {
	const quoted = quote([script]);
	return `if [ "$(id -u)" -eq 0 ]; then sh -c ${quoted}; else sudo -n sh -c ${quoted}; fi`;
};

const runHostCommand = async (
	serverId: string | undefined,
	command: string,
): Promise<{ stdout: string; stderr: string }> => {
	if (serverId) {
		return execAsyncRemote(serverId, command);
	}
	if (isRunningInContainer()) {
		return execAsync(buildContainerHostCommand(command));
	}
	return execAsync(command);
};

const runRootCommand = async (
	serverId: string | undefined,
	script: string,
): Promise<{ stdout: string; stderr: string }> => {
	if (serverId) {
		return execAsyncRemote(serverId, buildRootShellCommand(script));
	}
	if (isRunningInContainer()) {
		return execAsync(buildContainerHostCommand(script));
	}
	return execAsync(buildRootShellCommand(script));
};

const formatProbeError = (error: unknown): string => {
	const raw =
		error instanceof Error
			? (error as { stderr?: string }).stderr || error.message
			: String(error);
	return raw.replace(/\s+/g, " ").trim().slice(0, 300);
};

const shouldReportProbeError = (error: unknown): boolean => {
	const message =
		`${error instanceof Error ? error.message : ""} ${(error as { stderr?: string }).stderr ?? ""}`.toLowerCase();
	if (
		/nvidia-smi[^\n]*not found|command not found|no such file or directory/.test(
			message,
		)
	) {
		return false;
	}
	if (
		/not a swarm manager|not part of a swarm|swarm mode is not enabled|docker swarm is not enabled/.test(
			message,
		)
	) {
		return false;
	}
	return true;
};

export const parseNvidiaDriverVersion = (output: string): string | undefined =>
	output
		.split(/\r?\n/)
		.map((line) => line.trim())
		.find(Boolean);

export const parseNvidiaGpuInfo = (
	output: string,
): { gpuModel?: string; memoryInfo?: string } => {
	const line = output
		.split(/\r?\n/)
		.map((value) => value.trim())
		.find(Boolean);
	if (!line) return {};
	const [gpuModel, memoryInfo] = line.split(",").map((value) => value.trim());
	return {
		gpuModel: gpuModel || undefined,
		memoryInfo: memoryInfo || undefined,
	};
};

export const parseNvidiaGpuDevices = (output: string): GPUDevice[] => {
	const devices: GPUDevice[] = [];
	for (const rawLine of output.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line) continue;
		const fields = line.split(",").map((value) => value.trim());
		if (fields.length < 2) continue;
		const [indexRaw, uuidRaw, modelRaw, ...rest] = fields;
		const parsedIndex = Number.parseInt(indexRaw ?? "", 10);
		const [memory, utilization, memoryUsed] = rest;
		devices.push({
			index: Number.isFinite(parsedIndex) ? parsedIndex : devices.length,
			uuid: uuidRaw || undefined,
			model: modelRaw || undefined,
			memory: memory || undefined,
			...(utilization && { utilization }),
			...(memoryUsed && { memoryUsed }),
		});
	}
	return devices;
};

export const parseCudaVersion = (output: string): string | undefined => {
	for (const line of output.split(/\r?\n/)) {
		const match = line.match(/CUDA Version\s*:\s*([\d.]+)/);
		if (match) return match[1];
	}
	return undefined;
};

const checkGpuDriver = async (serverId?: string) => {
	const driverCommand =
		"nvidia-smi --query-gpu=driver_version --format=csv,noheader";
	const { stdout: nvidiaSmi } = await runHostCommand(serverId, driverCommand);

	const driverVersion = parseNvidiaDriverVersion(nvidiaSmi);
	if (!driverVersion) {
		return {
			driverVersion: undefined,
			driverInstalled: false,
			availableGPUs: 0,
		};
	}

	const countCommand =
		"nvidia-smi --query-gpu=gpu_name --format=csv,noheader | wc -l";
	const { stdout: gpuCount } = await runHostCommand(serverId, countCommand);
	const parsedCount = Number.parseInt(gpuCount.trim(), 10);

	return {
		driverVersion,
		driverInstalled: true,
		availableGPUs: Number.isFinite(parsedCount) ? parsedCount : 0,
	};
};

const hasRuntimeBinary = async (serverId?: string): Promise<boolean> => {
	const runtimeCommand =
		"command -v nvidia-container-runtime >/dev/null 2>&1 && echo yes || echo no";
	const { stdout: runtimeBinary } = await runHostCommand(
		serverId,
		runtimeCommand,
	);
	return runtimeBinary.trim() === "yes";
};

export const parseToolkitInstallSupport = (
	output: string,
): GpuToolkitInstallSupport => {
	const fields = new Map<string, string>();
	const managers = new Set<string>();
	for (const rawLine of output.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line) continue;
		const separator = line.indexOf("=");
		if (separator === -1) continue;
		const key = line.slice(0, separator).trim();
		const value = line.slice(separator + 1).trim();
		if (key === "PM") {
			managers.add(value.toLowerCase());
		} else {
			fields.set(key, value);
		}
	}

	const unquote = (value: string | undefined): string =>
		(value ?? "").trim().replace(/^(['"])(.*)\1$/, "$2");
	const id = unquote(fields.get("ID")).toLowerCase();
	const idLike = unquote(fields.get("ID_LIKE")).toLowerCase();
	const versionId = unquote(fields.get("VERSION_ID"));
	const distro = [id, versionId].filter(Boolean).join(" ") || undefined;
	const familyTokens = new Set([id, ...idLike.split(/\s+/)].filter(Boolean));
	const isDebianFamily =
		familyTokens.has("debian") || familyTokens.has("ubuntu");
	const isRhelFamily =
		familyTokens.has("rhel") ||
		familyTokens.has("centos") ||
		familyTokens.has("fedora") ||
		["azurelinux", "mariner", "cbl-mariner"].some((value) =>
			familyTokens.has(value),
		);

	if (isDebianFamily) {
		if (managers.has("apt-get")) {
			return { supported: true, packageManager: "apt", distro };
		}
		return {
			supported: false,
			distro,
			reason:
				"apt-get is required for automatic installation on this distribution.",
		};
	}
	if (isRhelFamily) {
		if (managers.has("dnf")) {
			return { supported: true, packageManager: "dnf", distro };
		}
		if (managers.has("yum")) {
			return { supported: true, packageManager: "yum", distro };
		}
		return {
			supported: false,
			distro,
			reason:
				"dnf or yum is required for automatic installation on this distribution.",
		};
	}
	return {
		supported: false,
		distro,
		reason: distro
			? "Automatic installation is only supported on Debian/Ubuntu and RHEL/Fedora-based distributions."
			: "Could not identify a supported Linux distribution.",
	};
};

const checkToolkitInstallSupport = async (
	serverId?: string,
): Promise<GpuToolkitInstallSupport> => {
	try {
		const { stdout } = await runHostCommand(
			serverId,
			TOOLKIT_INSTALL_PROBE_COMMAND,
		);
		return parseToolkitInstallSupport(stdout);
	} catch {
		return {
			supported: false,
			reason: "Could not inspect the host Linux distribution.",
		};
	}
};

export const buildToolkitInstallScript = (
	packageManager: GpuToolkitPackageManager,
): string => {
	if (packageManager === "apt") {
		return [
			"set -eu",
			"umask 022",
			"export DEBIAN_FRONTEND=noninteractive",
			"apt-get update",
			"apt-get install -y --no-install-recommends ca-certificates curl gnupg2",
			"tmpdir=$(mktemp -d)",
			`trap 'rm -rf "$tmpdir"' EXIT`,
			'curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey -o "$tmpdir/gpgkey"',
			"mkdir -p /usr/share/keyrings",
			'gpg --dearmor --yes -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg "$tmpdir/gpgkey"',
			'curl -fsSL https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list -o "$tmpdir/list"',
			`sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' "$tmpdir/list" > /etc/apt/sources.list.d/nvidia-container-toolkit.list`,
			"apt-get update",
			"apt-get install -y nvidia-container-toolkit",
			"command -v nvidia-container-runtime >/dev/null 2>&1",
		].join("\n");
	}

	const packageCommand = packageManager;
	return [
		"set -eu",
		"umask 022",
		`${packageCommand} install -y curl`,
		"mkdir -p /etc/yum.repos.d",
		"curl -fsSL https://nvidia.github.io/libnvidia-container/stable/rpm/nvidia-container-toolkit.repo -o /etc/yum.repos.d/nvidia-container-toolkit.repo",
		`${packageCommand} install -y nvidia-container-toolkit`,
		"command -v nvidia-container-runtime >/dev/null 2>&1",
	].join("\n");
};

export const parseToolkitUpdateProbe = (
	packageManager: GpuToolkitPackageManager,
	output: string,
): GpuToolkitUpdateInfo => {
	const fields = new Map<string, string>();
	const lines = output.split(/\r?\n/);
	const checkOutput: string[] = [];
	let inCheckOutput = false;
	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (line === "CHECK_OUTPUT_BEGIN") {
			inCheckOutput = true;
			continue;
		}
		if (line === "CHECK_OUTPUT_END") {
			inCheckOutput = false;
			continue;
		}
		if (inCheckOutput) {
			checkOutput.push(line);
			continue;
		}
		const separator = line.indexOf("=");
		if (separator === -1) continue;
		fields.set(
			line.slice(0, separator).trim(),
			line.slice(separator + 1).trim(),
		);
	}

	const installedRaw = fields.get("INSTALLED") ?? "";
	const installedVersion =
		installedRaw && installedRaw !== "(none)" ? installedRaw : undefined;
	if (!installedVersion) {
		return {
			supported: false,
			updateAvailable: false,
			packageManager,
			reason:
				"Installed NVIDIA Container Toolkit package version could not be determined.",
		};
	}

	if (packageManager === "apt") {
		const availableRaw = fields.get("AVAILABLE") ?? "";
		const availableVersion =
			availableRaw && availableRaw !== "(none)" ? availableRaw : undefined;
		if (!availableVersion) {
			return {
				supported: false,
				updateAvailable: false,
				packageManager,
				installedVersion,
				reason:
					"Could not determine the available NVIDIA Container Toolkit package version.",
			};
		}
		return {
			supported: true,
			updateAvailable: fields.get("UPDATE") === "yes",
			packageManager,
			installedVersion,
			availableVersion,
		};
	}

	const exitCode = Number.parseInt(fields.get("CHECK_EXIT") ?? "", 10);
	if (exitCode !== 0 && exitCode !== 100) {
		return {
			supported: false,
			updateAvailable: false,
			packageManager,
			installedVersion,
			reason:
				"Could not check for NVIDIA Container Toolkit updates with cached package metadata.",
		};
	}
	let availableVersion: string | undefined;
	for (const line of checkOutput) {
		const match = line.match(/^nvidia-container-toolkit(?:\.\S+)?\s+(\S+)/);
		if (match?.[1]) {
			availableVersion = match[1];
			break;
		}
	}
	return {
		supported: true,
		updateAvailable: exitCode === 100,
		packageManager,
		installedVersion,
		...(availableVersion ? { availableVersion } : {}),
	};
};

const probeToolkitUpdate = async (
	serverId: string | undefined,
	support: GpuToolkitInstallSupport,
): Promise<GpuToolkitUpdateInfo> => {
	if (!support.supported || !support.packageManager) {
		return {
			supported: false,
			updateAvailable: false,
			packageManager: support.packageManager,
			distro: support.distro,
			reason:
				support.reason ??
				"Automatic NVIDIA Container Toolkit updates are not supported on this server.",
		};
	}
	const command =
		support.packageManager === "apt"
			? TOOLKIT_APT_UPDATE_PROBE_COMMAND
			: toolkitRpmUpdateProbeCommand(support.packageManager);
	try {
		const { stdout } = await runHostCommand(serverId, command);
		return {
			...parseToolkitUpdateProbe(support.packageManager, stdout),
			packageManager: support.packageManager,
			distro: support.distro,
		};
	} catch {
		return {
			supported: false,
			updateAvailable: false,
			packageManager: support.packageManager,
			distro: support.distro,
			reason: "Could not inspect installed NVIDIA Container Toolkit packages.",
		};
	}
};

export const buildToolkitUpdateScript = (
	packageManager: GpuToolkitPackageManager,
): string => {
	if (packageManager === "apt") {
		return [
			"set -eu",
			"umask 022",
			"export DEBIAN_FRONTEND=noninteractive",
			"apt-get update",
			"apt-get install -y --only-upgrade nvidia-container-toolkit",
			"command -v nvidia-container-runtime >/dev/null 2>&1",
		].join("\n");
	}

	return [
		"set -eu",
		"umask 022",
		`${packageManager} upgrade -y nvidia-container-toolkit`,
		"command -v nvidia-container-runtime >/dev/null 2>&1",
	].join("\n");
};

export async function checkGPUContainerToolkitUpdate(
	serverId?: string,
): Promise<GpuToolkitUpdateInfo> {
	const [runtimeInstalled, support] = await Promise.all([
		hasRuntimeBinary(serverId),
		checkToolkitInstallSupport(serverId),
	]);
	if (!runtimeInstalled) {
		return {
			supported: false,
			updateAvailable: false,
			packageManager: support.packageManager,
			distro: support.distro,
			reason: "NVIDIA Container Toolkit is not installed.",
		};
	}
	return probeToolkitUpdate(serverId, support);
}

export async function updateGPUContainerToolkit(
	serverId?: string,
): Promise<GPUToolkitUpdateResult> {
	const [runtimeInstalled, support] = await Promise.all([
		hasRuntimeBinary(serverId),
		checkToolkitInstallSupport(serverId),
	]);
	if (!runtimeInstalled) {
		throw new Error(
			"NVIDIA Container Toolkit is not installed. Install it before checking for updates.",
		);
	}
	if (!support.supported || !support.packageManager) {
		const reason =
			support.reason ?? "Automatic updates are not supported on this server.";
		throw new Error(
			`${reason} Update it manually: ${TOOLKIT_INSTALL_DOCS_URL}`,
		);
	}

	const updateInfo = await probeToolkitUpdate(serverId, support);
	if (!updateInfo.supported) {
		throw new Error(
			`${updateInfo.reason ?? "Unable to check for updates."} Update it manually: ${TOOLKIT_INSTALL_DOCS_URL}`,
		);
	}
	if (!updateInfo.updateAvailable) {
		return {
			updated: false,
			alreadyUpToDate: true,
			packageManager: support.packageManager,
			...(support.distro ? { distro: support.distro } : {}),
		};
	}

	const script = buildToolkitUpdateScript(support.packageManager);
	try {
		await runRootCommand(serverId, script);
	} catch (error) {
		if (
			error instanceof Error &&
			error.message.includes("password is required")
		) {
			throw new Error(
				"Sudo access required. Please run with appropriate permissions.",
			);
		}
		throw new Error(
			`Failed to update NVIDIA Container Toolkit: ${formatProbeError(error)}`,
		);
	}

	const stillInstalled = await hasRuntimeBinary(serverId).catch(() => false);
	if (!stillInstalled) {
		throw new Error(
			"NVIDIA Container Toolkit update completed, but nvidia-container-runtime was not detected. Check the package manager output and reinstall it manually if needed.",
		);
	}

	return {
		updated: true,
		alreadyUpToDate: false,
		packageManager: support.packageManager,
		...(support.distro ? { distro: support.distro } : {}),
	};
}

const checkRuntime = async (serverId?: string) => {
	const runtimeInstalled = await hasRuntimeBinary(serverId);

	const { stdout: runtimeInfo } = await runHostCommand(
		serverId,
		'docker info --format "{{json .Runtimes}}"',
	);
	const { stdout: defaultRuntime } = await runHostCommand(
		serverId,
		'docker info --format "{{.DefaultRuntime}}"',
	);

	const runtimes = JSON.parse(runtimeInfo) as Record<string, unknown>;
	const hasNvidiaRuntime = "nvidia" in runtimes;
	const isDefaultRuntime = defaultRuntime.trim() === "nvidia";

	return {
		runtimeInstalled,
		runtimeConfigured: hasNvidiaRuntime && isDefaultRuntime,
	};
};

export const parseSwarmGpuResources = (resources: unknown) => {
	let gpuSchedulingMode: GpuSchedulingMode | "none" = "none";
	let gpuResources = 0;

	if (Array.isArray(resources)) {
		const genericResources = resources as Array<{
			DiscreteResourceSpec?: { Kind?: string; Value?: number };
			NamedResourceSpec?: { Kind?: string; Value?: string };
		}>;
		const namedGpuUuids = genericResources
			.map((resource) => resource.NamedResourceSpec)
			.filter((named): named is { Kind: string; Value: string } =>
				Boolean(
					named &&
						named.Kind?.toLowerCase() === GPU_RESOURCE_KIND.toLowerCase() &&
						named.Value?.trim(),
				),
			)
			.map((named) => named.Value.trim());
		if (namedGpuUuids.length > 0) {
			gpuSchedulingMode = "uuid";
			gpuResources = namedGpuUuids.length;
		} else {
			const discrete = genericResources.find(
				(resource) =>
					resource.DiscreteResourceSpec?.Kind?.toLowerCase() ===
					GPU_RESOURCE_KIND.toLowerCase(),
			)?.DiscreteResourceSpec;
			if (discrete) {
				gpuSchedulingMode = "count";
				gpuResources = discrete.Value ?? 0;
			}
		}
	}

	return {
		swarmEnabled: gpuResources > 0,
		gpuResources,
		gpuSchedulingMode,
	};
};

const checkSwarmResources = async (serverId?: string) => {
	const { stdout: resources } = await runHostCommand(
		serverId,
		"docker node inspect self --format '{{json .Description.Resources.GenericResources}}'",
	);
	if (!resources || resources.trim() === "null") {
		return parseSwarmGpuResources(undefined);
	}
	return parseSwarmGpuResources(JSON.parse(resources));
};

interface SwarmNodeInspect {
	ID?: string;
	Spec?: {
		Labels?: Record<string, string>;
		Role?: string;
		Availability?: string;
	};
	Description?: {
		Hostname?: string;
		Platform?: { Architecture?: string; OS?: string };
		Resources?: { GenericResources?: unknown };
	};
	Status?: { State?: string };
}

export interface SwarmGpuCapacity {
	maxGpusPerNode: number;
	totalGpus: number;
	matchingNodes: number;
	gpuNodes: number;
}

const swarmNodeAttribute = (node: SwarmNodeInspect, key: string) => {
	if (key === "node.id") return node.ID;
	if (key === "node.hostname") return node.Description?.Hostname;
	if (key === "node.role") return node.Spec?.Role;
	if (key === "node.platform.os") return node.Description?.Platform?.OS;
	if (key === "node.platform.arch")
		return node.Description?.Platform?.Architecture;
	if (key.startsWith("node.labels."))
		return node.Spec?.Labels?.[key.slice("node.labels.".length)] ?? "";
	return undefined;
};

const matchesSwarmConstraint = (node: SwarmNodeInspect, constraint: string) => {
	const match = constraint.replace(/\s/g, "").match(/^(.+?)(==|!=)(.+)$/);
	if (!match) return true;
	const [, key = "", operator, value] = match;
	const actual = swarmNodeAttribute(node, key);
	if (actual === undefined) return true;
	return (actual === value) === (operator === "==");
};

export const getSwarmGpuCapacityFromNodes = (
	nodes: SwarmNodeInspect[],
	constraints: string[] = [],
): SwarmGpuCapacity => {
	let maxGpusPerNode = 0;
	let totalGpus = 0;
	let matchingNodes = 0;
	let gpuNodes = 0;

	for (const node of nodes) {
		if (
			node.Status?.State !== "ready" ||
			node.Spec?.Availability !== "active" ||
			!constraints.every((constraint) =>
				matchesSwarmConstraint(node, constraint),
			)
		) {
			continue;
		}
		matchingNodes++;
		const { gpuResources } = parseSwarmGpuResources(
			node.Description?.Resources?.GenericResources,
		);
		if (gpuResources > 0) {
			gpuNodes++;
			totalGpus += gpuResources;
			maxGpusPerNode = Math.max(maxGpusPerNode, gpuResources);
		}
	}

	return { maxGpusPerNode, totalGpus, matchingNodes, gpuNodes };
};

const SWARM_NODE_GPU_PROBE_COMMAND = [
	"ids=$(docker node ls -q 2>/dev/null) || exit 0",
	'for id in $ids; do docker node inspect "$id" --format "{{json .}}" 2>/dev/null || true; done',
].join("\n");

export const getEligibleSwarmGpuCapacity = async (
	serverId?: string,
	constraints: string[] = [],
): Promise<SwarmGpuCapacity> => {
	const { stdout } = await runHostCommand(
		serverId,
		SWARM_NODE_GPU_PROBE_COMMAND,
	);
	const nodes: SwarmNodeInspect[] = [];
	for (const line of stdout.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		try {
			nodes.push(JSON.parse(trimmed) as SwarmNodeInspect);
		} catch {}
	}
	return getSwarmGpuCapacityFromNodes(nodes, constraints);
};

const checkGpuInfo = async (serverId?: string) => {
	const { stdout: gpuInfo } = await runHostCommand(
		serverId,
		"nvidia-smi --query-gpu=index,uuid,gpu_name,memory.total,utilization.gpu,memory.used --format=csv,noheader",
	);
	const gpus = parseNvidiaGpuDevices(gpuInfo);
	const first = gpus[0];
	return {
		gpuModel: first?.model,
		memoryInfo: first?.memory,
		gpus,
	};
};

const checkCudaSupport = async (serverId?: string) => {
	const { stdout: cudaInfo } = await runHostCommand(
		serverId,
		'nvidia-smi -q | grep "CUDA Version"',
	);
	const cudaVersion = parseCudaVersion(cudaInfo);
	return { cudaVersion, cudaSupport: Boolean(cudaVersion) };
};

export async function checkGPUStatus(serverId?: string): Promise<GPUInfo> {
	if (serverId) {
		await execAsyncRemote(serverId, "true");
	}

	const [
		driverResult,
		runtimeResult,
		swarmResult,
		gpuInfoResult,
		cudaResult,
		toolkitInstallResult,
	] = await Promise.allSettled([
		checkGpuDriver(serverId),
		checkRuntime(serverId),
		checkSwarmResources(serverId),
		checkGpuInfo(serverId),
		checkCudaSupport(serverId),
		checkToolkitInstallSupport(serverId),
	]);

	const errors: string[] = [];
	const take = <T>(
		result: PromiseSettledResult<T>,
		label: string,
		fallback: T,
	): T => {
		if (result.status === "fulfilled") return result.value;
		if (shouldReportProbeError(result.reason)) {
			errors.push(`${label}: ${formatProbeError(result.reason)}`);
		}
		return fallback;
	};

	const driverInfo = take(driverResult, "NVIDIA driver", {
		driverVersion: undefined,
		driverInstalled: false,
		availableGPUs: 0,
	});
	const gpuInfo = take(gpuInfoResult, "GPU info", {
		gpuModel: undefined,
		memoryInfo: undefined,
		gpus: [] as GPUDevice[],
	});
	const runtimeInfo = take(runtimeResult, "NVIDIA container runtime", {
		runtimeInstalled: false,
		runtimeConfigured: false,
	});
	const swarmInfo = take(swarmResult, "Docker Swarm GPU resources", {
		swarmEnabled: false,
		gpuResources: 0,
		gpuSchedulingMode: "none" as const,
	});
	const cudaInfo = take(cudaResult, "CUDA support", {
		cudaVersion: undefined,
		cudaSupport: false,
	});
	const toolkitInstall = take(
		toolkitInstallResult,
		"NVIDIA Container Toolkit installer",
		{
			supported: false,
			reason: "Unable to detect automatic installation support.",
		},
	);

	return {
		...driverInfo,
		...runtimeInfo,
		...swarmInfo,
		...gpuInfo,
		...cudaInfo,
		toolkitInstall,
		errors,
	};
}

export interface GpuGenericResource {
	DiscreteResourceSpec: {
		Kind: typeof GPU_RESOURCE_KIND;
		Value: number;
	};
}

export const resolveGpuSchedulingMode = (
	gpus: GPUDevice[],
	availableGPUs: number,
): GpuSchedulingMode => {
	const uuids = gpus
		.map((gpu) => gpu.uuid?.trim())
		.filter((uuid): uuid is string => Boolean(uuid));
	return availableGPUs > 0 &&
		gpus.length === availableGPUs &&
		uuids.length === availableGPUs &&
		new Set(uuids).size === availableGPUs
		? "uuid"
		: "count";
};

export const createDaemonConfig = (
	availableGPUs: number,
	gpus?: GPUDevice[],
) => {
	const mode =
		gpus && gpus.length > 0
			? resolveGpuSchedulingMode(gpus, availableGPUs)
			: "count";
	const nodeGenericResources =
		mode === "uuid" && gpus
			? gpus.map((gpu) => `${GPU_RESOURCE_KIND}=${gpu.uuid?.trim() ?? ""}`)
			: [`${GPU_RESOURCE_KIND}=${availableGPUs}`];
	return {
		runtimes: {
			nvidia: {
				path: "nvidia-container-runtime",
				runtimeArgs: [] as string[],
			},
		},
		"default-runtime": "nvidia",
		"node-generic-resources": nodeGenericResources,
	};
};

export const buildGpuGenericResources = (
	gpuCount: number | null | undefined,
): GpuGenericResource[] | undefined => {
	const count = Math.trunc(Number(gpuCount ?? 0));
	if (!Number.isFinite(count) || count <= 0) return undefined;
	return [{ DiscreteResourceSpec: { Kind: GPU_RESOURCE_KIND, Value: count } }];
};

export const applyGpuGenericResources = <T extends { Reservations?: object }>(
	resources: T,
	gpuCount: number | null | undefined,
): T => {
	const gpuResources = buildGpuGenericResources(gpuCount);
	if (!gpuResources) return resources;
	return {
		...resources,
		Reservations: {
			...(resources.Reservations ?? {}),
			GenericResources: gpuResources,
		},
	};
};

type DockerDaemonConfig = ReturnType<typeof createDaemonConfig>;
type DaemonConfigRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is DaemonConfigRecord =>
	typeof value === "object" && value !== null && !Array.isArray(value);

export const parseDaemonConfig = (
	raw: string | undefined,
): DaemonConfigRecord => {
	if (!raw?.trim()) return {};
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new Error(
			`Existing ${DAEMON_JSON_PATH} is not valid JSON. Fix or remove it before enabling GPU support.`,
		);
	}
	if (!isRecord(parsed)) {
		throw new Error(
			`Existing ${DAEMON_JSON_PATH} must contain a JSON object. Fix or remove it before enabling GPU support.`,
		);
	}
	return parsed;
};

export const mergeDaemonConfig = (
	existingRaw: string | undefined,
	desired: DockerDaemonConfig,
): DaemonConfigRecord => {
	const existing = parseDaemonConfig(existingRaw);
	const existingRuntimes = isRecord(existing.runtimes) ? existing.runtimes : {};
	const existingNvidia = isRecord(existingRuntimes.nvidia)
		? existingRuntimes.nvidia
		: {};
	const existingResources = existing["node-generic-resources"];
	if (
		existingResources !== undefined &&
		(!Array.isArray(existingResources) ||
			existingResources.some((value) => typeof value !== "string"))
	) {
		throw new Error(
			`Existing ${DAEMON_JSON_PATH} has an invalid "node-generic-resources" value. It must be an array of strings.`,
		);
	}
	const nonGpuResources = (
		(existingResources as string[] | undefined) ?? []
	).filter((resource) => !/^\s*(?:gpu|nvidia-gpu)\s*=/i.test(resource));

	return {
		...existing,
		runtimes: {
			...existingRuntimes,
			nvidia: {
				...existingNvidia,
				...desired.runtimes.nvidia,
			},
		},
		"default-runtime": desired["default-runtime"],
		"node-generic-resources": [
			...nonGpuResources,
			...desired["node-generic-resources"],
		],
	};
};

export const serializeDaemonConfig = (config: DaemonConfigRecord): string =>
	`${JSON.stringify(config, null, 2)}\n`;

const SWARM_RESOURCE_ASSIGNMENT = /^\s*swarm-resource\s*=/;

const parseTopLevelSwarmResource = (line: string): string | undefined => {
	const match = line
		.trim()
		.match(/^swarm-resource\s*=\s*(?:"([^"]*)"|'([^']*)')(?:\s*#.*)?$/);
	return match?.[1] ?? match?.[2];
};

const getTopLevelSwarmResourceValues = (content: string): string[] => {
	const values: string[] = [];
	for (const line of content.split(/\r?\n/)) {
		if (/^\s*\[/.test(line)) break;
		if (!SWARM_RESOURCE_ASSIGNMENT.test(line)) continue;
		const value = parseTopLevelSwarmResource(line);
		if (value !== undefined) values.push(value);
	}
	return values;
};

export const hasNvidiaSwarmResource = (content: string): boolean => {
	const values = getTopLevelSwarmResourceValues(content);
	return (
		values.length === 1 &&
		`swarm-resource = "${values[0]}"` === SWARM_RESOURCE_LINE
	);
};

export const updateSwarmResourceConfig = (
	existing: string | undefined,
): string => {
	const content = existing ?? "";
	if (hasNvidiaSwarmResource(content)) return content;

	const desiredLine = SWARM_RESOURCE_LINE;
	const lines = content
		.replace(/\r\n/g, "\n")
		.split("\n")
		.filter((line) => !SWARM_RESOURCE_ASSIGNMENT.test(line));
	const firstSectionIndex = lines.findIndex((line) => /^\s*\[/.test(line));
	if (firstSectionIndex === -1) {
		while (lines.at(-1) === "") lines.pop();
		lines.push(desiredLine);
		return `${lines.filter((line, index) => index < lines.length - 1 || line).join("\n")}\n`;
	}
	lines.splice(firstSectionIndex, 0, desiredLine);
	return `${lines.join("\n").replace(/\s+$/, "")}\n`;
};

const readRootFile = async (
	serverId: string | undefined,
	path: string,
): Promise<FileSnapshot> => {
	const quotedPath = quote([path]);
	const script = `if [ -f ${quotedPath} ]; then printf '${FILE_PRESENT_MARKER}\\n'; cat ${quotedPath}; else printf '${FILE_MISSING_MARKER}\\n'; fi`;
	const { stdout } = await runRootCommand(serverId, script);
	if (stdout.startsWith(`${FILE_PRESENT_MARKER}\n`)) {
		return {
			exists: true,
			content: stdout.slice(FILE_PRESENT_MARKER.length + 1),
		};
	}
	return { exists: false, content: "" };
};

const writeRootFile = async (
	serverId: string | undefined,
	path: string,
	content: string,
): Promise<void> => {
	const tmpPath = `${path}.dokploy-tmp-${Date.now()}`;
	const target = quote([path]);
	const tmp = quote([tmpPath]);
	const script = [
		"umask 077",
		`mkdir -p ${quote([dirname(path)])}`,
		`printf '%s' ${quote([content])} > ${tmp}`,
		`if [ -e ${target} ]; then chown "$(stat -c '%u:%g' ${target})" ${tmp} && chmod "$(stat -c '%a' ${target})" ${tmp}; fi`,
		`mv ${tmp} ${target}`,
	].join(" && ");
	await runRootCommand(serverId, script);
};

const removeRootFile = async (
	serverId: string | undefined,
	path: string,
): Promise<void> => {
	await runRootCommand(serverId, `rm -f ${quote([path])}`);
};

const restoreRootFiles = async (
	serverId: string | undefined,
	snapshots: Array<{ path: string; snapshot: FileSnapshot }>,
): Promise<void> => {
	for (const { path, snapshot } of snapshots) {
		if (snapshot.exists) {
			await writeRootFile(serverId, path, snapshot.content);
		} else {
			await removeRootFile(serverId, path);
		}
	}
};

export const validateDaemonConfig = async (
	serverId: string | undefined,
	content: string,
): Promise<void> => {
	const script = [
		"umask 077",
		"tmp=$(mktemp /tmp/dokploy-daemon-validate-XXXXXX.json) || exit 1",
		"trap 'rm -f \"$tmp\"' EXIT",
		`printf '%s' ${quote([content])} > "$tmp"`,
		"if command -v dockerd >/dev/null 2>&1 && dockerd --help 2>&1 | grep -q -- '--validate'; then",
		'  dockerd --validate --config-file "$tmp"',
		"fi",
	].join("\n");
	try {
		await runRootCommand(serverId, script);
	} catch (error) {
		throw new Error(
			`Docker rejected the merged ${DAEMON_JSON_PATH}: ${formatProbeError(error)}`,
		);
	}
};

export const isValidGPUConfigBackupDirectory = (directory: string): boolean =>
	BACKUP_DIRECTORY_PATTERN.test(directory) && !directory.includes("..");

const backupRootFiles = async (
	serverId: string | undefined,
): Promise<string> => {
	const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
	const backupDir = `${BACKUP_ROOT}/${BACKUP_PREFIX}${timestamp}`;
	const script = [
		"set -e",
		"umask 077",
		`mkdir -p ${quote([backupDir])}`,
		...[DAEMON_JSON_PATH, NVIDIA_CONFIG_PATH].map((path) => {
			const backupName = basename(path);
			const destination = quote([`${backupDir}/${backupName}`]);
			const absentMarker = quote([`${backupDir}/${backupName}.absent`]);
			return `if [ -f ${quote([path])} ]; then cp -a ${quote([path])} ${destination}; else : > ${absentMarker}; fi`;
		}),
		`if [ -d ${quote([BACKUP_ROOT])} ]; then ls -1d ${BACKUP_ROOT}/${BACKUP_PREFIX}* 2>/dev/null | sort -r | tail -n +${MAX_GPU_BACKUPS + 1} | while IFS= read -r dir; do rm -rf -- "$dir"; done; fi`,
	].join("\n");
	await runRootCommand(serverId, script);
	return backupDir;
};

export async function listGPUConfigBackups(
	serverId?: string,
): Promise<string[]> {
	const script = `if [ -d ${quote([BACKUP_ROOT])} ]; then for dir in ${BACKUP_ROOT}/${BACKUP_PREFIX}*; do [ -d "$dir" ] && printf '%s\\n' "$dir"; done; fi`;
	const { stdout } = await runRootCommand(serverId, script);
	return stdout
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((directory) => isValidGPUConfigBackupDirectory(directory))
		.sort()
		.reverse();
}

const validatePrerequisites = (initialStatus: GPUInfo) => {
	if (!initialStatus.driverInstalled) {
		throw new Error(
			"NVIDIA drivers not installed. Please install appropriate NVIDIA drivers first.",
		);
	}
	if (!initialStatus.cudaSupport) {
		throw new Error(
			"CUDA support not detected via nvidia-smi. Install a compatible NVIDIA driver with CUDA support first.",
		);
	}
	if (!initialStatus.runtimeInstalled) {
		throw new Error(
			"NVIDIA Container Runtime not installed. Please install nvidia-container-runtime first.",
		);
	}
	if (initialStatus.availableGPUs < 1) {
		throw new Error("No NVIDIA GPUs detected on this server.");
	}
};

export async function installGPUContainerToolkit(
	serverId?: string,
): Promise<GPUToolkitInstallResult> {
	const status = await checkGPUStatus(serverId);
	const support = status.toolkitInstall;
	if (status.runtimeInstalled) {
		return {
			installed: true,
			alreadyInstalled: true,
			...(support.packageManager
				? { packageManager: support.packageManager }
				: {}),
			...(support.distro ? { distro: support.distro } : {}),
		};
	}
	if (!status.driverInstalled || status.availableGPUs < 1) {
		throw new Error(
			"A working NVIDIA GPU driver and at least one NVIDIA GPU are required before installing the NVIDIA Container Toolkit.",
		);
	}
	if (!support.supported || !support.packageManager) {
		const reason =
			support.reason ??
			"Automatic installation is not supported on this server.";
		throw new Error(
			`${reason} Install it manually: ${TOOLKIT_INSTALL_DOCS_URL}`,
		);
	}

	const script = buildToolkitInstallScript(support.packageManager);
	try {
		await runRootCommand(serverId, script);
	} catch (error) {
		if (
			error instanceof Error &&
			error.message.includes("password is required")
		) {
			throw new Error(
				"Sudo access required. Please run with appropriate permissions.",
			);
		}
		throw new Error(
			`Failed to install NVIDIA Container Toolkit: ${formatProbeError(error)}`,
		);
	}

	const runtimeInstalled = await hasRuntimeBinary(serverId).catch(() => false);
	if (!runtimeInstalled) {
		throw new Error(
			"NVIDIA Container Toolkit installation completed, but nvidia-container-runtime was not detected. Check the package manager output and install it manually if needed.",
		);
	}

	return {
		installed: true,
		alreadyInstalled: false,
		packageManager: support.packageManager,
		...(support.distro ? { distro: support.distro } : {}),
	};
}

const getNodeId = async (serverId?: string) => {
	const { stdout: nodeId } = await runHostCommand(
		serverId,
		'docker info --format "{{.Swarm.NodeID}}"',
	);
	const trimmedNodeId = nodeId.trim();
	if (!trimmedNodeId) {
		throw new Error("Setup Server before enabling GPU support");
	}
	return trimmedNodeId;
};

const addGpuLabel = async (nodeId: string, serverId?: string) => {
	const labelCommand = `docker node update --label-add gpu=true ${quote([nodeId])}`;
	await runHostCommand(serverId, labelCommand);
};

const hasGpuLabel = async (serverId?: string): Promise<boolean> => {
	const { stdout } = await runHostCommand(
		serverId,
		"docker node inspect self --format '{{json .Spec.Labels}}'",
	);
	try {
		const labels = JSON.parse(stdout.trim() || "{}") as Record<
			string,
			string
		> | null;
		return labels?.gpu === "true";
	} catch {
		return false;
	}
};

const RESTART_DOCKER_COMMAND =
	"if command -v systemctl >/dev/null 2>&1 && systemctl daemon-reload && systemctl restart docker; then exit 0; fi; " +
	"if command -v service >/dev/null 2>&1 && service docker restart; then exit 0; fi; " +
	"if command -v rc-service >/dev/null 2>&1 && rc-service docker restart; then exit 0; fi; " +
	"echo 'Unable to restart Docker: tried systemctl, service, and rc-service' >&2; exit 1";

const restartDocker = async (serverId?: string) => {
	await runRootCommand(serverId, RESTART_DOCKER_COMMAND);
};

const scheduleDockerRestart = async (serverId?: string): Promise<boolean> => {
	const unit = `dokploy-gpu-restart-${Date.now()}`;
	const restartScript =
		"systemctl restart docker || service docker restart || rc-service docker restart";
	const script = [
		"if ! command -v systemd-run >/dev/null 2>&1; then printf 'unsupported\\n'; exit 0; fi",
		`if systemd-run --quiet --collect --unit=${unit} --on-active=5s /bin/sh -c ${quote([restartScript])} >/dev/null 2>&1; then printf 'scheduled\\n'; else printf 'unsupported\\n'; fi`,
	].join("\n");
	const { stdout } = await runRootCommand(serverId, script);
	return stdout.trim() === "scheduled";
};

const waitForDocker = async (serverId?: string) => {
	let lastError: unknown;
	for (let attempt = 0; attempt < 30; attempt++) {
		try {
			const { stdout } = await runHostCommand(
				serverId,
				"docker info >/dev/null 2>&1 && printf 'ok\\n'",
			);
			if (stdout.trim() === "ok") return;
		} catch (error) {
			lastError = error;
		}
		await sleep(1000);
	}
	throw new Error(
		`Docker did not become available after restart${lastError ? `: ${formatProbeError(lastError)}` : ""}`,
	);
};

const waitForSwarmGpu = async (
	serverId: string | undefined,
	expectedGpus: number,
	expectedMode: GpuSchedulingMode,
) => {
	let lastError: unknown;
	for (let attempt = 0; attempt < 30; attempt++) {
		try {
			const status = await checkSwarmResources(serverId);
			if (
				status.swarmEnabled &&
				status.gpuResources === expectedGpus &&
				status.gpuSchedulingMode === expectedMode
			) {
				return;
			}
			lastError = undefined;
		} catch (error) {
			lastError = error;
		}
		await sleep(1000);
	}
	throw new Error(
		`GPU resources were not registered in Docker Swarm after restart${lastError ? `: ${formatProbeError(lastError)}` : ""}`,
	);
};

const verifySetup = async (
	serverId: string | undefined,
	expectedGpus: number,
	expectedMode: GpuSchedulingMode,
) => {
	const finalStatus = await checkGPUStatus(serverId);
	if (
		!finalStatus.swarmEnabled ||
		finalStatus.gpuResources !== expectedGpus ||
		finalStatus.gpuSchedulingMode !== expectedMode
	) {
		const details = finalStatus.errors.length
			? ` (${finalStatus.errors.join("; ")})`
			: "";
		throw new Error(`GPU support not detected in swarm after setup${details}`);
	}
	return finalStatus;
};

export async function setupGPUSupport(
	serverId?: string,
): Promise<GPUSetupResult> {
	const initialStatus = await checkGPUStatus(serverId);
	validatePrerequisites(initialStatus);
	const nodeId = await getNodeId(serverId);
	const desiredMode = resolveGpuSchedulingMode(
		initialStatus.gpus,
		initialStatus.availableGPUs,
	);
	const desiredConfig = createDaemonConfig(
		initialStatus.availableGPUs,
		desiredMode === "uuid" ? initialStatus.gpus : undefined,
	);

	const [daemonSnapshot, nvidiaSnapshot] = await Promise.all([
		readRootFile(serverId, DAEMON_JSON_PATH),
		readRootFile(serverId, NVIDIA_CONFIG_PATH),
	]);
	const existingDaemonConfig = parseDaemonConfig(daemonSnapshot.content);
	const mergedDaemonConfig = mergeDaemonConfig(
		daemonSnapshot.content,
		desiredConfig,
	);
	const daemonChanged = !isDeepStrictEqual(
		existingDaemonConfig,
		mergedDaemonConfig,
	);
	const nextDaemonContent = serializeDaemonConfig(mergedDaemonConfig);
	const nextNvidiaContent = updateSwarmResourceConfig(nvidiaSnapshot.content);
	const nvidiaChanged =
		!nvidiaSnapshot.exists || nextNvidiaContent !== nvidiaSnapshot.content;

	const alreadyReady =
		initialStatus.swarmEnabled &&
		initialStatus.gpuSchedulingMode === desiredMode &&
		initialStatus.runtimeConfigured &&
		initialStatus.gpuResources === initialStatus.availableGPUs;

	if (!daemonChanged && !nvidiaChanged && alreadyReady) {
		if (!(await hasGpuLabel(serverId))) {
			await addGpuLabel(nodeId, serverId);
			return {
				changed: true,
				restartScheduled: false,
				restartRequired: false,
				gpuSchedulingMode: desiredMode,
			};
		}
		return {
			changed: false,
			restartScheduled: false,
			restartRequired: false,
			gpuSchedulingMode: desiredMode,
		};
	}

	const snapshots = [
		{ path: DAEMON_JSON_PATH, snapshot: daemonSnapshot },
		{ path: NVIDIA_CONFIG_PATH, snapshot: nvidiaSnapshot },
	];
	const writes: Array<{ path: string; content: string }> = [];
	if (daemonChanged) {
		await validateDaemonConfig(serverId, nextDaemonContent);
		writes.push({ path: DAEMON_JSON_PATH, content: nextDaemonContent });
	}
	if (nvidiaChanged) {
		writes.push({ path: NVIDIA_CONFIG_PATH, content: nextNvidiaContent });
	}

	let backupDirectory: string | undefined;
	let configTouched = false;
	let restartStarted = false;
	try {
		if (writes.length > 0) {
			backupDirectory = await backupRootFiles(serverId);
			configTouched = true;
			for (const write of writes) {
				await writeRootFile(serverId, write.path, write.content);
			}
		}

		await addGpuLabel(nodeId, serverId);

		if (!serverId && isRunningInContainer()) {
			const scheduled = await scheduleDockerRestart(serverId);
			return {
				changed: true,
				restartScheduled: scheduled,
				restartRequired: !scheduled,
				backupDirectory,
				gpuSchedulingMode: desiredMode,
			};
		}

		await restartDocker(serverId);
		restartStarted = true;
		await waitForSwarmGpu(serverId, initialStatus.availableGPUs, desiredMode);
		await verifySetup(serverId, initialStatus.availableGPUs, desiredMode);
		return {
			changed: true,
			restartScheduled: false,
			restartRequired: false,
			backupDirectory,
			gpuSchedulingMode: desiredMode,
		};
	} catch (error) {
		if (configTouched && !restartStarted) {
			await restoreRootFiles(serverId, snapshots).catch(() => undefined);
		}
		if (
			error instanceof Error &&
			error.message.includes("password is required")
		) {
			throw new Error(
				"Sudo access required. Please run with appropriate permissions.",
			);
		}
		throw error;
	}
}

const readBackupSnapshot = async (
	serverId: string | undefined,
	backupDirectory: string,
	path: string,
): Promise<FileSnapshot> => {
	const backupFile = `${backupDirectory}/${basename(path)}`;
	const file = await readRootFile(serverId, backupFile);
	if (file.exists) return file;
	const absentMarker = await readRootFile(serverId, `${backupFile}.absent`);
	if (absentMarker.exists) return { exists: false, content: "" };
	throw new Error(
		`Backup ${backupDirectory} does not contain ${basename(path)}`,
	);
};

export async function restoreGPUSupport(
	serverId: string | undefined,
	backupDirectory: string,
): Promise<GPURestoreResult> {
	if (!isValidGPUConfigBackupDirectory(backupDirectory)) {
		throw new Error("Invalid GPU configuration backup directory");
	}

	const [daemonBackup, nvidiaBackup] = await Promise.all([
		readBackupSnapshot(serverId, backupDirectory, DAEMON_JSON_PATH),
		readBackupSnapshot(serverId, backupDirectory, NVIDIA_CONFIG_PATH),
	]);
	if (daemonBackup.exists) {
		await validateDaemonConfig(serverId, daemonBackup.content);
	}
	const backupSnapshots = [
		{ path: DAEMON_JSON_PATH, snapshot: daemonBackup },
		{ path: NVIDIA_CONFIG_PATH, snapshot: nvidiaBackup },
	];
	const [currentDaemon, currentNvidia] = await Promise.all([
		readRootFile(serverId, DAEMON_JSON_PATH),
		readRootFile(serverId, NVIDIA_CONFIG_PATH),
	]);
	const currentSnapshots = [
		{ path: DAEMON_JSON_PATH, snapshot: currentDaemon },
		{ path: NVIDIA_CONFIG_PATH, snapshot: currentNvidia },
	];

	let configTouched = false;
	let restartStarted = false;
	try {
		configTouched = true;
		await restoreRootFiles(serverId, backupSnapshots);

		if (!serverId && isRunningInContainer()) {
			const scheduled = await scheduleDockerRestart(serverId);
			return {
				restored: true,
				restartScheduled: scheduled,
				restartRequired: !scheduled,
				backupDirectory,
			};
		}

		await restartDocker(serverId);
		restartStarted = true;
		await waitForDocker(serverId);
		return {
			restored: true,
			restartScheduled: false,
			restartRequired: false,
			backupDirectory,
		};
	} catch (error) {
		if (configTouched && !restartStarted) {
			await restoreRootFiles(serverId, currentSnapshots).catch(() => undefined);
		}
		if (
			error instanceof Error &&
			error.message.includes("password is required")
		) {
			throw new Error(
				"Sudo access required. Please run with appropriate permissions.",
			);
		}
		throw error;
	}
}
