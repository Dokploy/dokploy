import { cn } from "~/lib/utils";

const STATUS: Record<string, { label: string; dot: string }> = {
	running: { label: "Deploying", dot: "bg-v2-build v2-pulse" },
	done: { label: "Running", dot: "bg-v2-ok" },
	error: { label: "Failed", dot: "bg-v2-err" },
	cancelled: { label: "Cancelled", dot: "bg-v2-warn" },
	idle: { label: "Idle", dot: "bg-v2-faint" },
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
