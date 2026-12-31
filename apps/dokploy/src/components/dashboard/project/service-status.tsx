import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

const inProgress = (label: string) => ({
	label,
	color: "app-state-deploying",
	dot: "app-pulse",
	busy: true,
});

const STATUS: Record<
	string,
	{ label: string; color: string; dot?: string; busy?: boolean }
> = {
	running: inProgress("Deploying"),
	starting: inProgress("Starting"),
	stopping: inProgress("Stopping"),
	restarting: inProgress("Restarting"),
	done: { label: "Running", color: "app-state-running" },
	error: { label: "Failed", color: "app-state-failed" },
	cancelled: { label: "Cancelled", color: "app-state-idle" },
	idle: { label: "Idle", color: "app-state-idle" },
};

/** The color class sets --state, which everything inside can use. */
export const getServiceState = (status?: string | null) =>
	STATUS[status ?? "idle"] ?? STATUS.idle!;

export const ServiceStatus = ({
	status,
	className,
	labelClassName,
}: {
	status?: string | null;
	className?: string;
	labelClassName?: string;
}) => {
	const { label, color, dot } = getServiceState(status);
	return (
		<span className={cn("inline-flex items-center gap-1.5", className)}>
			<span
				aria-hidden
				className={cn("size-[7px] rounded-full bg-(--state)", color, dot)}
			/>
			<span className={labelClassName}>{label}</span>
		</span>
	);
};

export const ServiceStatusDot = ({
	status,
	className,
}: {
	status?: string | null;
	className?: string;
}) => {
	const { label, color, dot } = getServiceState(status);
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<span className={cn("rounded-full bg-background", className)}>
					<span
						className={cn("block size-3 rounded-full bg-(--state)", color, dot)}
					/>
					<span className="sr-only">{label}</span>
				</span>
			</TooltipTrigger>
			<TooltipContent>{label}</TooltipContent>
		</Tooltip>
	);
};
