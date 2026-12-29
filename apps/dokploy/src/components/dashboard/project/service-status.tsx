import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

const STATUS: Record<string, { label: string; dot: string }> = {
	running: {
		label: "Deploying",
		dot: "bg-yellow-500 app-pulse",
	},
	done: { label: "Running", dot: "bg-green-600 dark:bg-green-500" },
	error: { label: "Failed", dot: "bg-destructive" },
	cancelled: { label: "Cancelled", dot: "bg-muted-foreground" },
	idle: { label: "Idle", dot: "bg-muted-foreground/70" },
};

export const ServiceStatus = ({
	status,
	className,
}: {
	status?: string | null;
	className?: string;
}) => {
	const { label, dot } = STATUS[status ?? "idle"] ?? STATUS.idle!;
	return (
		<span className={cn("inline-flex items-center gap-1.5", className)}>
			<span aria-hidden className={cn("size-[7px] rounded-full", dot)} />
			{label}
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
	const { label, dot } = STATUS[status ?? "idle"] ?? STATUS.idle!;
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<span className={cn("rounded-full bg-background", className)}>
					<span className={cn("block size-3 rounded-full", dot)} />
					<span className="sr-only">{label}</span>
				</span>
			</TooltipTrigger>
			<TooltipContent>{label}</TooltipContent>
		</Tooltip>
	);
};
