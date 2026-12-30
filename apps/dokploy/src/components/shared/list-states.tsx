import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";

export const EMPTY_STATE_CLASS =
	"app-empty flex flex-col items-center gap-4 rounded-xl border border-dashed border-border px-6 py-12 text-center";

export function EmptyStateContent({
	icon: Icon,
	title,
	description,
}: {
	icon: LucideIcon;
	title: string;
	description?: ReactNode;
}) {
	return (
		<>
			<div className="relative flex size-10 items-center justify-center rounded-lg border border-border bg-card shadow-[0_1px_0_color-mix(in_srgb,var(--foreground)_4%,transparent)]">
				<Icon className="size-[18px] text-muted-foreground" />
			</div>
			<div className="flex max-w-sm flex-col items-center gap-1">
				<span className="text-sm font-medium text-foreground">{title}</span>
				{description && (
					<span className="text-[13px] leading-relaxed text-muted-foreground">
						{description}
					</span>
				)}
			</div>
		</>
	);
}

export function EmptyState({
	icon,
	title,
	description,
	action,
	className,
}: {
	icon: LucideIcon;
	title: string;
	description?: ReactNode;
	action?: ReactNode;
	className?: string;
}) {
	return (
		<div className={cn(EMPTY_STATE_CLASS, className)}>
			<EmptyStateContent icon={icon} title={title} description={description} />
			{action && (
				<div className="flex flex-wrap items-center justify-center gap-2 pt-1">
					{action}
				</div>
			)}
		</div>
	);
}

export function ListToolbar({
	count,
	noun,
	plural = `${noun}s`,
	children,
}: {
	count: number;
	noun: string;
	plural?: string;
	children?: ReactNode;
}) {
	return (
		<div className="app-toolbar flex flex-wrap items-center justify-between gap-3">
			<p className="text-sm text-muted-foreground">
				{count} {count === 1 ? noun : plural}
			</p>
			{children && (
				<div className="flex flex-wrap items-center gap-2">{children}</div>
			)}
		</div>
	);
}

const TITLE_WIDTHS = ["38%", "30%", "44%", "26%", "34%"];
const META_WIDTHS = ["22%", "28%", "18%", "24%", "20%"];

export function ListLoader({ rows = 4 }: { rows?: number }) {
	return (
		<div
			className="app-sheet overflow-hidden"
			aria-busy="true"
			aria-label="Loading"
		>
			{Array.from({ length: rows }, (_, i) => (
				<div
					key={i}
					className="flex items-center gap-3 border-b border-border px-4 py-3.5 last:border-b-0"
					style={{ opacity: 1 - i * 0.18 }}
				>
					<div className="flex flex-1 flex-col gap-2">
						<Skeleton className="h-3" style={{ width: TITLE_WIDTHS[i % 5] }} />
						<Skeleton className="h-2.5" style={{ width: META_WIDTHS[i % 5] }} />
					</div>
					<Skeleton className="h-6 w-16" />
				</div>
			))}
		</div>
	);
}

export const LIST_TH = "app-label border-b px-3 py-3 lg:px-[18px] font-normal";
export const LIST_TD =
	"border-b border-accent px-3 py-3 lg:px-[18px] align-middle";
export const LIST_ROW =
	"transition-colors hover:bg-muted [&:last-child>td]:border-b-0";

export function ListTable({
	columns,
	className,
	children,
}: {
	columns: ReactNode[];
	className?: string;
	children: ReactNode;
}) {
	return (
		<div className={cn("app-sheet overflow-x-auto", className)}>
			<table className="w-full text-left text-[13px]">
				<thead>
					<tr>
						{columns.map((column, i) => (
							<th
								key={i}
								className={cn(LIST_TH, i === columns.length - 1 && "w-0")}
							>
								{column}
							</th>
						))}
					</tr>
				</thead>
				<tbody>{children}</tbody>
			</table>
		</div>
	);
}

export function RowList({ children }: { children: ReactNode }) {
	return <div className="app-sheet @container overflow-hidden">{children}</div>;
}

export function Row({
	title,
	meta,
	status,
	actions,
	dimmed,
	nowrap,
	stackActions,
}: {
	title: ReactNode;
	meta?: ReactNode;
	status?: ReactNode;
	actions?: ReactNode;
	dimmed?: boolean;
	nowrap?: boolean;
	/** In a narrow list, puts the actions in their own row of equal buttons. */
	stackActions?: boolean;
}) {
	return (
		<div
			className={cn(
				"relative flex items-center gap-3 border-b border-border px-4 py-3 transition-colors last:border-b-0 hover:bg-muted",
				!nowrap && "flex-wrap",
			)}
		>
			<div
				className={cn(
					"flex min-w-0 flex-1 basis-48 flex-col gap-0.5",
					stackActions && "@max-[30rem]:basis-0",
					dimmed && "opacity-50",
				)}
			>
				<div className="flex min-w-0 items-center gap-2 text-sm font-medium">
					{title}
				</div>
				{meta && (
					<div className="truncate text-xs text-muted-foreground">{meta}</div>
				)}
			</div>
			{(status || actions) && (
				<div
					className={cn(
						"ml-auto flex shrink-0 items-center gap-3",
						stackActions &&
							"@max-[30rem]:contents @max-[30rem]:[&>span]:h-9 @max-[30rem]:[&>span]:px-3 @max-[30rem]:[&>span]:text-[13px]",
					)}
				>
					{status}
					{actions && (
						<div
							className={cn(
								"app-row-actions relative flex shrink-0 items-center",
								stackActions &&
									"@max-[30rem]:w-full @max-[30rem]:gap-2 @max-[30rem]:*:flex-1 @max-[30rem]:*:border-border @max-[30rem]:*:bg-input/30",
							)}
						>
							{actions}
						</div>
					)}
				</div>
			)}
		</div>
	);
}

export function StatusPill({
	tone = "muted",
	children,
}: {
	tone?: "muted" | "success" | "warning" | "error";
	children: ReactNode;
}) {
	return (
		<span
			className={cn(
				"inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-border px-2 text-xs",
				{
					muted: "text-muted-foreground",
					success: "text-green-600 dark:text-green-500",
					warning: "text-yellow-600 dark:text-yellow-500",
					error: "text-destructive",
				}[tone],
			)}
		>
			<span className="size-1.5 rounded-full bg-current" />
			{children}
		</span>
	);
}
