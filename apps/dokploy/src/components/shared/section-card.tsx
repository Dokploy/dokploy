import type { LucideIcon } from "lucide-react";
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

export const SectionCard = ({
	icon: Icon,
	title,
	description,
	actions,
	children,
}: {
	icon: LucideIcon;
	title: string;
	description: string;
	actions?: ReactNode;
	children: ReactNode;
}) => (
	<SectionFrame>
		<div className="flex flex-wrap items-center justify-between gap-4 border-border border-b p-4 sm:p-6">
			<div className="flex min-w-0 flex-col gap-1.5">
				<h1 className="m-0 flex items-center gap-2 font-medium text-xl tracking-tight">
					<Icon
						className="size-6 flex-none text-muted-foreground"
						aria-hidden
					/>
					{title}
				</h1>
				<p className="m-0 text-sm text-muted-foreground">{description}</p>
			</div>
			{actions}
		</div>
		{children}
	</SectionFrame>
);
