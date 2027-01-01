import type { ReactNode } from "react";
import { cn } from "~/lib/utils";

export const SectionFrame = ({
	fill,
	children,
}: {
	fill?: boolean;
	children: ReactNode;
}) => (
	<div
		className={cn(
			"flex flex-1 flex-col rounded-xl border border-border bg-muted p-1.5 sm:p-2.5",
			fill && "min-h-0",
		)}
	>
		<div
			className={cn(
				"flex flex-1 flex-col rounded-lg bg-background",
				fill && "relative min-h-0 overflow-hidden",
			)}
		>
			{children}
		</div>
	</div>
);
