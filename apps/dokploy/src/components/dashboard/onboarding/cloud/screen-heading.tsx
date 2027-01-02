import { ArrowLeftIcon } from "lucide-react";
import type { ReactNode } from "react";

interface Props {
	title: ReactNode;
	children?: ReactNode;
}

export const ScreenHeading = ({ title, children }: Props) => (
	<div className="flex flex-col gap-1">
		<h1 className="text-lg font-semibold tracking-[-0.01em] text-foreground">
			{title}
		</h1>
		{children && (
			<p className="text-[13px] leading-relaxed text-muted-foreground">
				{children}
			</p>
		)}
	</div>
);

export const BackLink = ({ onClick }: { onClick: () => void }) => (
	<button
		type="button"
		onClick={onClick}
		className="-mb-2 flex w-fit items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
	>
		<ArrowLeftIcon className="size-3" />
		Back
	</button>
);

export const OptionRows = ({ children }: { children: ReactNode }) => (
	<div className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border">
		{children}
	</div>
);

export const OptionRow = ({
	icon,
	title,
	description,
	trailing,
	selected,
	onClick,
}: {
	icon?: ReactNode;
	title: ReactNode;
	description?: ReactNode;
	trailing?: ReactNode;
	selected?: boolean;
	onClick: () => void;
}) => (
	<button
		type="button"
		onClick={onClick}
		aria-pressed={selected}
		className={`group flex items-center gap-3 px-3.5 py-3 text-left transition-colors focus-visible:bg-foreground/[0.05] focus-visible:outline-none ${
			selected ? "bg-foreground/[0.06]" : "hover:bg-foreground/[0.03]"
		}`}
	>
		{icon && (
			<span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground">
				{icon}
			</span>
		)}
		<span className="flex min-w-0 flex-1 flex-col">
			<span className="text-sm font-medium text-foreground">{title}</span>
			{description && (
				<span className="text-xs text-muted-foreground">{description}</span>
			)}
		</span>
		{trailing}
	</button>
);

export const SectionLabel = ({ children }: { children: ReactNode }) => (
	<span className="text-xs font-medium text-muted-foreground">{children}</span>
);
