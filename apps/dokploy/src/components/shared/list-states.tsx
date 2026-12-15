import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";

export const EMPTY_STATE_CLASS =
	"flex flex-col items-center gap-4 rounded-xl border border-dashed px-6 py-12 text-center";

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
			<div className="flex size-11 items-center justify-center rounded-lg border bg-card shadow-xs">
				<Icon className="size-[18px] text-muted-foreground" />
			</div>
			<div className="flex max-w-md flex-col items-center gap-1.5">
				<span className="text-base font-medium text-foreground">{title}</span>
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
		<div className="flex flex-wrap items-center justify-between gap-3">
			<p className="text-sm text-muted-foreground">
				{count} {count === 1 ? noun : plural}
			</p>
			{children && (
				<div className="flex flex-wrap items-center gap-2">{children}</div>
			)}
		</div>
	);
}

export function ListLoader({ rows = 3 }: { rows?: number }) {
	return (
		<div
			className="overflow-hidden rounded-lg border"
			aria-busy="true"
			aria-label="Loading"
		>
			{Array.from({ length: rows }, (_, i) => (
				<div
					key={i}
					className="flex items-center gap-4 border-b px-[18px] py-4 last:border-b-0"
				>
					<div className="flex flex-1 flex-col gap-2">
						<Skeleton className="h-3.5 w-40" />
						<Skeleton className="h-3 w-64 max-w-full" />
					</div>
					<Skeleton className="h-7 w-16" />
				</div>
			))}
		</div>
	);
}

export const LIST_TH = "v2-label border-b px-[18px] py-3 font-normal";
export const LIST_TD = "border-b border-v2-hover px-[18px] py-3 align-middle";
export const LIST_ROW =
	"transition-colors hover:bg-v2-row [&:last-child>td]:border-b-0";

export function ListTable({
	columns,
	children,
}: {
	columns: ReactNode[];
	children: ReactNode;
}) {
	return (
		<div className="overflow-x-auto rounded-lg border">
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
