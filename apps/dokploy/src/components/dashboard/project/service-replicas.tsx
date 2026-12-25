import { cn } from "~/lib/utils";
import type { ReplicaSummary } from "./use-environment-graph";

const VISIBLE_TASKS = 2;

export const ServiceReplicas = ({
	replicas: { desired, tasks, network },
}: {
	replicas: ReplicaSummary;
}) => {
	const running = tasks?.filter((task) => task.state === "running").length;
	const visible = tasks?.slice(0, VISIBLE_TASKS) ?? [];
	const hidden = (tasks?.length ?? 0) - visible.length;

	return (
		<span className="flex flex-col gap-2 border-t border-border pt-2.5 text-[11px] text-muted-foreground">
			{visible.length > 0 && (
				<span className="flex items-center">
					{visible.map((task, index) => (
						<span key={index} className="contents">
							{index > 0 && (
								<span aria-hidden className="h-px w-3 flex-none bg-input" />
							)}
							<span
								title={task.state}
								className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-input px-2 py-1 text-foreground/85"
							>
								<span
									aria-hidden
									className={cn(
										"size-1.5 flex-none rounded-full",
										task.state === "running"
											? "bg-green-600 dark:bg-green-500"
											: "bg-orange-600 dark:bg-orange-400",
									)}
								/>
								<span className="truncate">{task.node}</span>
								<span className="sr-only">{task.state}</span>
							</span>
						</span>
					))}
					{hidden > 0 && <span className="pl-2">+{hidden}</span>}
				</span>
			)}
			<span className="truncate">
				{running === undefined
					? `${desired} replicas`
					: `${running} of ${desired} replicas`}
				{network && ` on ${network}`}
			</span>
		</span>
	);
};
