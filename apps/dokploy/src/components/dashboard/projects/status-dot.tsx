import { cn } from "~/lib/utils";

const DOT_COLOR: Record<string, string> = {
	done: "bg-green-600 dark:bg-green-500",
	running: "bg-orange-600 dark:bg-orange-400 app-pulse",
	error: "bg-destructive",
	cancelled: "bg-yellow-600 dark:bg-yellow-500",
	idle: "bg-muted-foreground/70",
};

export const STATUS_LABEL: Record<string, string> = {
	done: "Healthy",
	running: "Deploying",
	error: "Failed",
	cancelled: "Cancelled",
	idle: "Idle",
};

interface Props {
	status?: string | null;
	className?: string;
}

export const StatusDot = ({ status, className }: Props) => (
	<span
		aria-hidden
		className={cn(
			"size-[7px] flex-none rounded-full",
			DOT_COLOR[status ?? "idle"] ?? "bg-muted-foreground/70",
			className,
		)}
	/>
);
