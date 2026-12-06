import type {
	ApplicationRuntimeState,
	ApplicationRuntimeStatus as RuntimeStatus,
} from "@dokploy/server/services/application-runtime-state";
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
}: {
	status?: RuntimeStatus;
}) {
	const state = status?.state ?? "unknown";
	const { label, className } = states[state];
	const replicas =
		status && status.runningReplicas !== null && status.desiredReplicas !== null
			? `${status.runningReplicas}/${status.desiredReplicas}`
			: null;
	const lastObserved =
		state === "unknown" && status?.observedAt
			? `Last checked successfully ${new Date(status.observedAt).toLocaleString()}`
			: null;
	const details = status?.error ?? lastObserved;
	const badge = (
		<Badge
			variant="outline"
			className={className}
			tabIndex={details ? 0 : undefined}
		>
			{label}
			{replicas && <span className="tabular-nums">{replicas}</span>}
		</Badge>
	);

	if (!details) return badge;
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
					{details}
				</TooltipContent>
			</Tooltip>
		</TooltipProvider>
	);
}
