import { cn } from "~/lib/utils";

const TONE: Record<string, string> = {
	done: "bg-v2-ok",
	running: "bg-v2-warn v2-pulse",
	error: "bg-v2-err",
	idle: "bg-v2-faint",
	cancelled: "bg-v2-faint",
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
			TONE[status ?? "idle"] ?? TONE.idle,
			className,
		)}
	/>
);
