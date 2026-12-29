import type { ReactNode } from "react";
import { TERMINAL_BACKGROUND } from "~/lib/terminal-theme";
import { cn } from "~/lib/utils";

interface Props {
	title: ReactNode;
	actions?: ReactNode;
	className?: string;
	children: ReactNode;
}

export const TerminalWindow = ({
	title,
	actions,
	className,
	children,
}: Props) => (
	<div
		className={cn(
			"flex flex-col overflow-hidden rounded-lg border border-zinc-800 shadow-lg",
			className,
		)}
		style={{ backgroundColor: TERMINAL_BACKGROUND }}
	>
		<div className="flex h-9 shrink-0 items-center gap-3 border-b border-zinc-800 bg-zinc-900/60 px-3">
			<div className="flex gap-1.5" aria-hidden>
				<span className="size-2.5 rounded-full bg-zinc-700" />
				<span className="size-2.5 rounded-full bg-zinc-700" />
				<span className="size-2.5 rounded-full bg-zinc-700" />
			</div>
			<div className="min-w-0 flex-1 truncate font-mono text-xs text-zinc-400">
				{title}
			</div>
			{actions}
		</div>
		<div className="min-h-0 flex-1 px-3 py-2">{children}</div>
	</div>
);

export const TerminalShellSwitch = <T extends string>({
	value,
	options,
	onChange,
}: {
	value: T;
	options: { value: T; label: string }[];
	onChange: (value: T) => void;
}) => (
	<div className="flex shrink-0 rounded-md border border-zinc-800 p-0.5">
		{options.map((option) => (
			<button
				key={option.value}
				type="button"
				onClick={() => onChange(option.value)}
				className={cn(
					"rounded px-2 py-0.5 font-mono text-[11px] transition-colors",
					value === option.value
						? "bg-zinc-800 text-zinc-100"
						: "text-zinc-500 hover:text-zinc-300",
				)}
			>
				{option.label}
			</button>
		))}
	</div>
);
