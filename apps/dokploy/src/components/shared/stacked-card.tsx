import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "~/lib/utils";

interface Props {
	title: string;
	description?: ReactNode;
	icon?: LucideIcon;
	action?: ReactNode;
	className?: string;
	children: ReactNode;
}

export const StackedCard = ({
	title,
	description,
	icon: Icon,
	action,
	className,
	children,
}: Props) => (
	<section aria-label={title} className="app-stack flex min-w-0 flex-col">
		<div className="flex min-h-8 flex-none flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-1.5 text-xs text-muted-foreground">
			<div className="flex min-w-0 flex-col gap-0.5">
				<h2 className="flex min-w-0 items-center gap-1.5 tracking-wide">
					{Icon && <Icon className="size-3 flex-none" aria-hidden />}
					<span className="truncate">{title}</span>
				</h2>
				{description && (
					<p className="text-muted-foreground/75">{description}</p>
				)}
			</div>
			{action}
		</div>
		<div className={cn("app-sheet flex-1 overflow-hidden p-4", className)}>
			{children}
		</div>
	</section>
);

export const SettingRow = ({
	title,
	description,
	status,
	htmlFor,
	className,
	children,
}: {
	title: string;
	description?: ReactNode;
	status?: ReactNode;
	htmlFor?: string;
	className?: string;
	children: ReactNode;
}) => {
	const Title = htmlFor ? "label" : "span";
	return (
		<div
			className={cn(
				"flex flex-col gap-3 px-4 py-3.5 lg:flex-row lg:items-center lg:justify-between lg:gap-8",
				className,
			)}
		>
			<div className="flex min-w-0 flex-col gap-0.5">
				<div className="flex items-center gap-2">
					<Title htmlFor={htmlFor} className="text-sm font-medium">
						{title}
					</Title>
					{status}
				</div>
				{description && (
					<span className="text-xs text-muted-foreground">{description}</span>
				)}
			</div>
			{children}
		</div>
	);
};

export const CardFooterRow = ({
	hint,
	children,
}: {
	hint?: ReactNode;
	children: ReactNode;
}) => (
	<div className="flex items-center justify-between gap-4 border-t border-border px-4 py-2.5">
		<span className="text-xs text-muted-foreground/70">{hint}</span>
		{children}
	</div>
);
