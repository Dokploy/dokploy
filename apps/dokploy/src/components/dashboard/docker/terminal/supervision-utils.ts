export type TerminalConnectionWay = "bash" | "sh" | "attach";

export const CRASH_LOOP_WINDOW_MS = 60_000;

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
	startedAtMs: number | null;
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

/**
 * Returns milliseconds remaining until a running container's crash-loop grace
 * window clears, or null if time passing alone will not change crashLooping.
 */
export const getCrashLoopExpiryDelayMs = (
	supervision: ContainerInspectSummary | null | undefined,
	nowMs = Date.now(),
): number | null => {
	if (
		!supervision?.running ||
		supervision.restarting ||
		supervision.restartCount < 3 ||
		supervision.startedAtMs === null
	) {
		return null;
	}
	const remaining = CRASH_LOOP_WINDOW_MS - (nowMs - supervision.startedAtMs);
	return remaining > 0 ? remaining : null;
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
	const parsedStart =
		typeof state.StartedAt === "string"
			? Date.parse(state.StartedAt)
			: Number.NaN;
	const startedAtMs =
		Number.isFinite(parsedStart) && parsedStart > 0 ? parsedStart : null;
	const uptimeMs =
		running && startedAtMs !== null ? Math.max(0, nowMs - startedAtMs) : 0;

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
			restarting ||
			(restartCount >= 3 && (!running || uptimeMs < CRASH_LOOP_WINDOW_MS)),
		startedAtMs,
	};
};
