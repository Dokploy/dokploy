import type {
	ApplicationRuntimeState,
	CheckedApplicationRuntimeStatus as RuntimeStatus,
} from "@dokploy/server/services/application-runtime";
import { Badge } from "~/components/ui/badge";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";

const states: Record<
	ApplicationRuntimeState,
	{ label: string; className?: string }
> = {
	running: {
		label: "Running",
		className: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400",
	},
	degraded: {
		label: "Degraded",
		className: "border-amber-500/50 text-amber-700 dark:text-amber-400",
	},
	down: { label: "Down", className: "border-destructive/50 text-destructive" },
	stopped: { label: "Stopped" },
	"not-deployed": { label: "Not deployed" },
	job: { label: "Swarm job" },
	unknown: { label: "Unknown" },
};

export function ApplicationRuntimeStatus({
	status,
	showDetails = true,
}: {
	status?: RuntimeStatus;
	showDetails?: boolean;
}) {
	const state = status?.state ?? "unknown";
	const { label, className } = states[state];
	const replicas =
		status && status.runningReplicas !== null && status.desiredReplicas !== null
			? `${status.runningReplicas}/${status.desiredReplicas}`
			: null;
	const hasDetails = showDetails && !!(status?.error || status?.checkedAt);
	const badge = (
		<Badge
			variant="outline"
			className={className}
			tabIndex={hasDetails ? 0 : undefined}
		>
			{label}
			{replicas && <span className="tabular-nums">{replicas}</span>}
		</Badge>
	);

	if (!hasDetails) return badge;
	return (
		<TooltipProvider>
			<Tooltip>
				<TooltipTrigger asChild>{badge}</TooltipTrigger>
				<TooltipContent
					side="bottom"
					align="start"
					sideOffset={6}
					className="wrap-anywhere"
				>
					{status?.error && <div>{status.error}</div>}
					{status?.checkedAt && (
						<div>Checked {new Date(status.checkedAt).toLocaleString()}</div>
					)}
					{state === "unknown" &&
						status?.lastSuccessfulAt &&
						status.lastSuccessfulAt.getTime() !==
							status.checkedAt?.getTime() && (
							<div>
								Last successful check{" "}
								{new Date(status.lastSuccessfulAt).toLocaleString()}
							</div>
						)}
				</TooltipContent>
			</Tooltip>
		</TooltipProvider>
	);
}
