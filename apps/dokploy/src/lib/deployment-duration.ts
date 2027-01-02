export const formatDeploymentDuration = (
	start: string | null,
	end: string | null,
	status: string | null,
) => {
	// Startup cancellation can leave finishedAt unset.
	if (!start || (!end && status !== "running")) return "—";
	const seconds = Math.max(
		0,
		Math.round(
			((end ? new Date(end) : new Date()).getTime() -
				new Date(start).getTime()) /
				1000,
		),
	);
	const minutes = Math.floor(seconds / 60);
	return minutes > 0
		? `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`
		: `${seconds}s`;
};
