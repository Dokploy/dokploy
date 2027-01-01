import { FancyAnsi } from "fancy-ansi";
import escapeRegExp from "lodash/escapeRegExp";
import { memo } from "react";
import { cn } from "~/lib/utils";
import { getLogType, type LogLine } from "./utils";

interface LogLineProps {
	log: LogLine;
	noTimestamp?: boolean;
	searchTerm?: string;
}

const fancyAnsi = new FancyAnsi();

export const TerminalLine = memo(function TerminalLine({
	log,
	noTimestamp,
	searchTerm,
}: LogLineProps) {
	const { timestamp, message, rawTimestamp } = log;
	const { type, color } = getLogType(message);

	const formattedTime = timestamp
		? `${timestamp.toLocaleDateString([], { month: "short", day: "numeric" })} ${timestamp.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}`
		: "";

	const highlightMessage = (text: string, term: string) => {
		if (!term) {
			return (
				<span
					className="transition-colors"
					dangerouslySetInnerHTML={{
						__html: fancyAnsi.toHtml(text),
					}}
				/>
			);
		}

		const htmlContent = fancyAnsi.toHtml(text);
		const searchRegex = new RegExp(`(${escapeRegExp(term)})`, "gi");

		const modifiedContent = htmlContent.replace(
			searchRegex,
			(match) =>
				`<span class="bg-orange-200/80 dark:bg-orange-900/80 font-bold">${match}</span>`,
		);

		return (
			<span
				className="transition-colors"
				dangerouslySetInnerHTML={{ __html: modifiedContent }}
			/>
		);
	};

	return (
		<div
			className={cn(
				"group flex gap-3 px-2 py-px font-mono text-[12.5px] leading-5",
				type === "error"
					? "bg-destructive/10 hover:bg-destructive/15"
					: type === "warning"
						? "bg-yellow-600/10 dark:bg-yellow-500/10 hover:bg-yellow-600/15 dark:hover:bg-yellow-500/15"
						: "hover:bg-foreground/[0.06]",
			)}
		>
			<span
				className={cn("my-0.5 w-0.5 shrink-0 rounded-full", color)}
				aria-hidden
			/>
			{!noTimestamp && (
				<span
					className="min-w-[15ch] shrink-0 whitespace-nowrap select-none tabular-nums text-muted-foreground/70"
					title={rawTimestamp ?? undefined}
				>
					{formattedTime}
				</span>
			)}
			<span
				className={cn(
					"w-[7ch] shrink-0 select-none text-[11.5px] max-sm:hidden",
					LEVEL_TEXT[type] ?? "text-muted-foreground",
				)}
			>
				{type}
			</span>
			<span className="min-w-0 flex-1 whitespace-pre-wrap break-all text-foreground">
				{highlightMessage(message, searchTerm || "")}
			</span>
		</div>
	);
});

const LEVEL_TEXT: Record<string, string> = {
	error: "text-destructive",
	warning: "text-yellow-600 dark:text-yellow-500",
	debug: "text-yellow-600 dark:text-yellow-500/80",
	success: "text-green-600 dark:text-green-500",
	info: "text-sky-500/80",
};
