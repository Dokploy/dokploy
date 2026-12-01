export type TerminalConnectionWay = "bash" | "sh" | "attach";

export interface ContainerInspectSummary {
	status: string;
	running: boolean;
	restarting: boolean;
	restartCount: number;
	exitCode: number | null;
	oomKilled: boolean;
	restartPolicy: string;
	openStdin: boolean | null;
	tty: boolean | null;
	crashLooping: boolean;
}

export const resolveDefaultTerminalWay = (
	supervision: ContainerInspectSummary | null | undefined,
): TerminalConnectionWay => {
	// Containers started with stdin open (-i) are typically interactive consoles
	// or non-HTTP processes; land on attach instead of exec'ing bash.
	if (supervision?.openStdin === true) {
		return "attach";
	}
	return "bash";
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

export const deriveSupervisionState = (
	inspect: unknown,
	nowMs = Date.now(),
): ContainerInspectSummary | null => {
	if (!isRecord(inspect)) return null;

	const state = isRecord(inspect.State) ? inspect.State : {};
	const config = isRecord(inspect.Config) ? inspect.Config : {};
	const hostConfig = isRecord(inspect.HostConfig) ? inspect.HostConfig : {};
	const policy = isRecord(hostConfig.RestartPolicy)
		? hostConfig.RestartPolicy
		: {};

	const running = state.Running === true;
	const restarting = state.Restarting === true;
	const status =
		typeof state.Status === "string" && state.Status
			? state.Status
			: restarting
				? "restarting"
				: running
					? "running"
					: "unknown";
	const restartCount =
		typeof inspect.RestartCount === "number" && inspect.RestartCount >= 0
			? inspect.RestartCount
			: 0;
	const exitCode = typeof state.ExitCode === "number" ? state.ExitCode : null;
	const startedMs =
		typeof state.StartedAt === "string"
			? Date.parse(state.StartedAt)
			: Number.NaN;
	const uptimeSeconds =
		running && startedMs > 0 ? Math.max(0, (nowMs - startedMs) / 1000) : 0;

	return {
		status,
		running,
		restarting,
		restartCount,
		exitCode,
		oomKilled: state.OOMKilled === true,
		restartPolicy:
			typeof policy.Name === "string" && policy.Name ? policy.Name : "no",
		openStdin: typeof config.OpenStdin === "boolean" ? config.OpenStdin : null,
		tty: typeof config.Tty === "boolean" ? config.Tty : null,
		crashLooping:
			restarting || (restartCount >= 3 && (!running || uptimeSeconds < 60)),
	};
};
