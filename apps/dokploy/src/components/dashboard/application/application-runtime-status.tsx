import type {
	ApplicationRuntimeState,
	ApplicationRuntimeStatus as RuntimeStatus,
} from "@dokploy/server/services/application-runtime-state";
import type { ComponentProps } from "react";
import { Badge } from "~/components/ui/badge";

const states = {
	running: { label: "Running", variant: "green" },
	degraded: { label: "Degraded", variant: "yellow" },
	down: { label: "Down", variant: "red" },
	stopped: { label: "Stopped", variant: "outline" },
	"not-deployed": { label: "Not deployed", variant: "outline" },
	job: { label: "Swarm job", variant: "outline" },
	unknown: { label: "Unknown", variant: "outline" },
} satisfies Record<
	ApplicationRuntimeState,
	{ label: string; variant: ComponentProps<typeof Badge>["variant"] }
>;

export function ApplicationRuntimeStatus({
	status,
	showDetails = false,
}: {
	status?: RuntimeStatus;
	showDetails?: boolean;
}) {
	const state = status?.state ?? "unknown";
	const { label, variant } = states[state];
	const replicas =
		status && status.runningReplicas !== null && status.desiredReplicas !== null
			? `${String(status.runningReplicas)}/${String(status.desiredReplicas)}`
			: null;
	const lastObserved =
		state === "unknown" && status?.observedAt
			? "Last checked successfully " +
				new Date(status.observedAt).toLocaleString()
			: null;
	return (
		<div className="flex min-w-0 flex-col items-start gap-1">
			<Badge
				variant={variant}
				title={status?.error ?? lastObserved ?? undefined}
			>
				{label}
				{replicas && <span className="tabular-nums">{replicas}</span>}
			</Badge>
			{showDetails && (status?.error ?? lastObserved) && (
				<p className="text-xs text-muted-foreground break-words max-w-full">
					{status?.error ?? lastObserved}
				</p>
			)}
		</div>
	);
}
