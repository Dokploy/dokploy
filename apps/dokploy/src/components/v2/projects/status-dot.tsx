import { cn } from "~/lib/utils";

const DOT_COLOR: Record<string, string> = {
	done: "bg-v2-faint",
	running: "bg-v2-warn v2-pulse",
	error: "bg-v2-err",
	cancelled: "bg-v2-faint",
	idle: "bg-v2-faint",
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
			DOT_COLOR[status ?? "idle"] ?? "bg-v2-faint",
			className,
		)}
	/>
);
