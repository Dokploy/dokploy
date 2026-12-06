export type ApplicationRuntimeState =
	| "running"
	| "degraded"
	| "down"
	| "stopped"
	| "not-deployed"
	| "job"
	| "unknown";

export interface ApplicationRuntimeStatus {
	state: ApplicationRuntimeState;
	runningReplicas: number | null;
	desiredReplicas: number | null;
	error: string | null;
	observedAt: Date | null;
}

export interface OutageState {
	downSince: Date | null;
	downNotified: boolean;
}

const OUTAGE_GRACE_MS = 60_000;
export const RUNTIME_POLL_INTERVAL_MS = 60_000;
export const RUNTIME_STALE_MS = 3 * RUNTIME_POLL_INTERVAL_MS;

export function getReplicaState(
	runningReplicas: number,
	desiredReplicas: number,
): ApplicationRuntimeState {
	if (desiredReplicas === 0) return "stopped";
	if (runningReplicas >= desiredReplicas) return "running";
	return runningReplicas === 0 ? "down" : "degraded";
}

export function getOutageTransition(
	current: ApplicationRuntimeState,
	previous: OutageState,
	checkedAt: Date,
	lastCheckedAt: Date | null,
) {
	if (current === "down") {
		const consecutive =
			lastCheckedAt &&
			checkedAt.getTime() - lastCheckedAt.getTime() <= RUNTIME_STALE_MS;
		const downSince =
			(consecutive || previous.downNotified ? previous.downSince : null) ??
			checkedAt;
		const notify =
			!previous.downNotified &&
			checkedAt.getTime() - downSince.getTime() >= OUTAGE_GRACE_MS;
		return {
			downSince,
			downNotified: previous.downNotified || notify,
			event: notify ? ("down" as const) : null,
		};
	}

	const keepOutage =
		previous.downNotified && (current === "unknown" || current === "degraded");
	return {
		downSince: keepOutage ? previous.downSince : null,
		downNotified: keepOutage,
		event:
			previous.downNotified && current === "running"
				? ("recovered" as const)
				: null,
	};
}
