import { cn } from "~/lib/utils";
import type { CanvasService } from "./services";

const STATUS = {
	done: { label: "Running", dot: "bg-v2-ok" },
	running: { label: "Deploying", dot: "bg-v2-build v2-pulse" },
	error: { label: "Error", dot: "bg-v2-err" },
	idle: { label: "Idle", dot: "bg-v2-faint" },
};

interface Props {
	status: CanvasService["status"];
	className?: string;
}

export const ServiceStatus = ({ status, className }: Props) => {
	const { label, dot } = STATUS[status ?? "idle"];
	return (
		<span className={cn("inline-flex items-center gap-1.5", className)}>
			<span aria-hidden className={cn("size-2 flex-none rounded-full", dot)} />
			{label}
		</span>
	);
};
