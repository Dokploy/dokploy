import type { ApplicationRuntimeStatus } from "./application-runtime";

export type ApplicationRuntimeFilter = "issues" | "unknown";

export function parseApplicationRuntimeFilter(value: unknown) {
	return value === "issues" || value === "unknown" ? value : undefined;
}

export function isApplicationRuntimeIssue(status?: ApplicationRuntimeStatus) {
	return status?.state === "down" || status?.state === "degraded";
}

export function summarizeApplicationRuntime(
	statuses: Record<string, ApplicationRuntimeStatus>,
) {
	let running = 0;
	let desired = 0;
	let known = 0;
	let affected = 0;
	let unknown = 0;

	for (const status of Object.values(statuses)) {
		if (status.runningReplicas !== null && status.desiredReplicas !== null) {
			running += status.runningReplicas;
			desired += status.desiredReplicas;
			known++;
		}
		if (isApplicationRuntimeIssue(status)) affected++;
		if (status.state === "unknown") unknown++;
	}

	return { running, desired, known, affected, unknown };
}
