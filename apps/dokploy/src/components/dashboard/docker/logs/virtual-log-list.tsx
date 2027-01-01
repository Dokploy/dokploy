import { useVirtualizer } from "@tanstack/react-virtual";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { cn } from "~/lib/utils";
import { TerminalLine } from "./terminal-line";
import type { LogLine } from "./utils";

const VERTICAL_PADDING = 16;
// Above this, render only visible rows; below it, keep every row in the DOM so Ctrl+F works.
const VIRTUALIZE_THRESHOLD = 5000;

interface Props {
	logs: LogLine[];
	className?: string;
	noTimestamp?: boolean;
	searchTerm?: string;
	children?: ReactNode;
}

export const VirtualLogList = ({
	logs,
	className,
	noTimestamp,
	searchTerm,
	children,
}: Props) => {
	const scrollRef = useRef<HTMLDivElement>(null);
	const lastScrollTop = useRef(0);
	const [autoScroll, setAutoScroll] = useState(true);
	const virtualize = logs.length > VIRTUALIZE_THRESHOLD;

	const virtualizer = useVirtualizer({
		count: logs.length,
		enabled: virtualize,
		getScrollElement: () => scrollRef.current,
		estimateSize: () => 20,
		getItemKey: useCallback(
			(index: number) => logs[index]?.id ?? index,
			[logs],
		),
		overscan: 20,
		paddingStart: VERTICAL_PADDING,
		paddingEnd: VERTICAL_PADDING,
		// Without this, align "end" stops short of paddingEnd and the bottom check below fails.
		scrollPaddingEnd: VERTICAL_PADDING,
	});

	const handleScroll = () => {
		if (!scrollRef.current) return;

		const { scrollTop, scrollHeight, clientHeight } = scrollRef.current;
		const isAtBottom = Math.abs(scrollHeight - scrollTop - clientHeight) < 10;
		// New lines can arrive before this event, so being off the bottom doesn't mean the user scrolled.
		if (isAtBottom) setAutoScroll(true);
		else if (scrollTop < lastScrollTop.current) setAutoScroll(false);
		lastScrollTop.current = scrollTop;
	};

	useEffect(() => {
		if (!autoScroll || logs.length === 0) return;
		if (virtualize) {
			virtualizer.scrollToIndex(logs.length - 1, { align: "end" });
		} else if (scrollRef.current) {
			scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
		}
	}, [logs, autoScroll, virtualize]);

	return (
		<div
			ref={scrollRef}
			onScroll={handleScroll}
			className={cn(
				"overflow-y-auto border rounded custom-logs-scrollbar",
				virtualize ? "px-4" : "p-4",
				className,
			)}
		>
			{virtualize ? (
				<div
					className="relative w-full"
					style={{ height: virtualizer.getTotalSize() }}
				>
					{virtualizer.getVirtualItems().map((item) => (
						<div
							key={item.key}
							data-index={item.index}
							ref={virtualizer.measureElement}
							className="absolute left-0 top-0 w-full"
							style={{ transform: `translateY(${item.start}px)` }}
						>
							<TerminalLine
								log={logs[item.index]!}
								noTimestamp={noTimestamp}
								searchTerm={searchTerm}
							/>
						</div>
					))}
				</div>
			) : logs.length > 0 ? (
				logs.map((log, index) => (
					<TerminalLine
						key={log.id ?? index}
						log={log}
						noTimestamp={noTimestamp}
						searchTerm={searchTerm}
					/>
				))
			) : (
				children
			)}
		</div>
	);
};
