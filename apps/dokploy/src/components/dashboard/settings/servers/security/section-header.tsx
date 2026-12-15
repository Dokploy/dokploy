import { Loader2, RefreshCw, ServerCrash } from "lucide-react";
import type { ReactNode } from "react";
import { StatusPill } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

interface Props {
	title: string;
	description: string;
	onRefresh: () => void;
	isRefreshing: boolean;
}

export const SectionHeader = ({
	title,
	description,
	onRefresh,
	isRefreshing,
}: Props) => (
	<div className="flex items-center justify-between gap-4">
		<div className="min-w-0">
			<h3 className="text-sm font-medium">{title}</h3>
			<p className="text-xs text-muted-foreground">{description}</p>
		</div>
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

const PILL_TONE: Record<string, "success" | "warning" | "error" | "muted"> = {
	green: "success",
	red: "error",
	destructive: "error",
	yellow: "warning",
	orange: "warning",
};

export const StatePill = ({
	variant,
	children,
}: {
	variant?: string | null;
	children: ReactNode;
}) => (
	<StatusPill tone={PILL_TONE[variant ?? ""] ?? "muted"}>{children}</StatusPill>
);

export const LoadingState = ({ label }: { label: string }) => (
	<div className="flex min-h-80 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
		<Loader2 className="size-6 animate-spin" />
		{label}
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
		<div className="flex min-h-80 flex-col items-center justify-center gap-4 px-6 text-center">
			<div className="flex size-12 items-center justify-center rounded-full bg-destructive/10">
				<ServerCrash className="size-6 text-destructive" />
			</div>
			<div className="max-w-md space-y-1">
				<h3 className="font-semibold">
					{isConnectionError
						? "Couldn't connect to the server"
						: "Something went wrong"}
				</h3>
				<p className="text-sm text-muted-foreground">
					{isConnectionError
						? "Dokploy could not reach this server over SSH. Check that it is online and reachable, then try again."
						: "The server returned an error while reading this information."}
				</p>
			</div>
			<code className="max-w-md break-all rounded-md bg-muted px-3 py-1.5 text-xs text-muted-foreground">
				{message}
			</code>
			<Button variant="outline" onClick={onRetry} isLoading={isRetrying}>
				<RefreshCw className="size-4" />
				Try again
			</Button>
		</div>
	);
};
