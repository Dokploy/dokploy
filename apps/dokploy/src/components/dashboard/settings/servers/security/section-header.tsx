import { Loader2, RefreshCw, Search, ServerCrash } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";

interface Props {
	description: string;
	onRefresh: () => void;
	isRefreshing: boolean;
}

export const SectionHeader = ({
	description,
	onRefresh,
	isRefreshing,
}: Props) => (
	<div className="flex items-center justify-between gap-4">
		<p className="text-sm text-muted-foreground">{description}</p>
		<Button
			variant="ghost"
			size="icon-sm"
			className="text-muted-foreground"
			aria-label="Refresh"
			title="Refresh"
			onClick={onRefresh}
			disabled={isRefreshing}
		>
			<RefreshCw className={cn("size-3.5", isRefreshing && "animate-spin")} />
		</Button>
	</div>
);

export const Section = ({
	title,
	actions,
	children,
}: {
	title: ReactNode;
	actions?: ReactNode;
	children: ReactNode;
}) => (
	<section className="flex flex-col gap-2">
		<div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
			<h4 className="app-label">{title}</h4>
			{actions && <div className="flex items-center gap-2">{actions}</div>}
		</div>
		{children}
	</section>
);

export const SearchInput = ({
	value,
	onChange,
	placeholder,
	className,
}: {
	value: string;
	onChange: (value: string) => void;
	placeholder: string;
	className?: string;
}) => (
	<div className={cn("relative shrink-0", className)}>
		<Search className="pointer-events-none absolute left-2.5 top-1/2 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
		<Input
			placeholder={placeholder}
			className="h-8 pl-8 text-[13px]"
			value={value}
			onChange={(e) => onChange(e.target.value)}
		/>
	</div>
);

export const EmptyRow = ({
	colSpan,
	children,
}: {
	colSpan: number;
	children: ReactNode;
}) => (
	<tr>
		<td
			colSpan={colSpan}
			className="px-[18px] py-8 text-center text-[13px] text-muted-foreground"
		>
			{children}
		</td>
	</tr>
);

export const ConnectingState = ({ label }: { label: string }) => (
	<div className="flex min-h-80 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
		<Loader2 className="size-5 animate-spin" />
		{label}
	</div>
);

export const LoadingState = () => (
	<div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
		<div className="flex items-center justify-between">
			<Skeleton className="h-3.5 w-72" />
			<Skeleton className="size-7" />
		</div>
		<div className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border border-border p-4 md:grid-cols-3">
			{[0, 1, 2].map((i) => (
				<div key={i} className="flex flex-col gap-2">
					<Skeleton className="h-2.5 w-20" />
					<Skeleton className="h-5 w-14" />
				</div>
			))}
		</div>
		<div className="overflow-hidden rounded-lg border border-border">
			{[0, 1, 2, 3].map((i) => (
				<div
					key={i}
					className="flex items-center gap-4 border-b border-border px-4 py-3.5 last:border-b-0"
					style={{ opacity: 1 - i * 0.18 }}
				>
					<Skeleton className="h-3 w-32" />
					<Skeleton className="h-3 w-24" />
					<Skeleton className="ml-auto h-3 w-16" />
				</div>
			))}
		</div>
	</div>
);

const CONNECTION_ERROR =
	/ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|timed out|handshake|connect/i;

interface ErrorStateProps {
	message: string;
	onRetry: () => void;
	isRetrying: boolean;
}

export const ErrorState = ({
	message,
	onRetry,
	isRetrying,
}: ErrorStateProps) => {
	const isConnectionError = CONNECTION_ERROR.test(message);
	return (
		<div className="flex flex-col items-center gap-4 rounded-lg border border-dashed border-border px-6 py-12 text-center">
			<div className="flex size-10 items-center justify-center rounded-lg border border-border bg-card">
				<ServerCrash className="size-[18px] text-muted-foreground" />
			</div>
			<div className="flex max-w-md flex-col items-center gap-1">
				<span className="text-sm font-medium text-foreground">
					{isConnectionError
						? "Couldn't connect to the server"
						: "Something went wrong"}
				</span>
				<span className="text-[13px] leading-relaxed text-muted-foreground">
					{isConnectionError
						? "Dokploy could not reach this server over SSH. Check that it is online and reachable, then try again."
						: "The server returned an error while reading this information."}
				</span>
			</div>
			<code className="max-w-md break-all rounded-md bg-muted px-3 py-1.5 text-xs text-muted-foreground">
				{message}
			</code>
			<Button
				variant="outline"
				size="sm"
				onClick={onRetry}
				isLoading={isRetrying}
			>
				Try again
			</Button>
		</div>
	);
};
