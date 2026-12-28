import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export const SectionFrame = ({ children }: { children: ReactNode }) => (
	<div className="flex flex-1 flex-col rounded-xl border border-border bg-muted p-1.5 sm:p-2.5">
		<div className="flex flex-1 flex-col rounded-lg bg-background">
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
