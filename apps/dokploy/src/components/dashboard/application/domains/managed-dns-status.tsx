import { Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { cn } from "~/lib/utils";
import type { RouterOutputs } from "~/utils/api";
import { type DnsSyncOutcome, showDnsSyncResult } from "./dns-sync-toast";

type DnsState = RouterOutputs["domain"]["byApplicationId"][number]["dns"];

const STATUS = {
	pending: { label: "Syncing", tone: "text-muted-foreground" },
	synced: { label: "Managed", tone: "text-green-600 dark:text-green-500" },
	adopted: { label: "Managed", tone: "text-green-600 dark:text-green-500" },
	covered: {
		label: "Covered by wildcard",
		tone: "text-green-600 dark:text-green-500",
	},
	conflict: {
		label: "DNS conflict",
		tone: "text-yellow-600 dark:text-yellow-500",
	},
	error: { label: "DNS error", tone: "text-destructive" },
} as const;

interface Props {
	dns: DnsState;
	providerName?: string;
	canManage: boolean;
	onSync: (replace: boolean) => Promise<DnsSyncOutcome["dnsSync"]>;
	onStopManaging: (releaseDnsRecord: boolean) => Promise<DnsSyncOutcome>;
	onChanged: () => void;
}

export const ManagedDnsStatus = ({
	dns,
	providerName,
	canManage,
	onSync,
	onStopManaging,
	onChanged,
}: Props) => {
	const [open, setOpen] = useState(false);
	const [isPending, setIsPending] = useState(false);
	const [isUnlinking, setIsUnlinking] = useState(false);
	const status = STATUS[dns?.status ?? "pending"];
	const record = dns?.record;
	const label =
		status.label === "Managed" && providerName
			? `Managed · ${providerName}`
			: status.label;

	const sync = async (replace = false) => {
		setIsPending(true);
		try {
			showDnsSyncResult({ dnsSync: await onSync(replace) });
			onChanged();
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error syncing the record",
			);
		} finally {
			setIsPending(false);
		}
	};

	const stopManaging = async (releaseDnsRecord: boolean) => {
		setIsUnlinking(true);
		try {
			showDnsSyncResult(await onStopManaging(releaseDnsRecord));
			toast.success("Dokploy no longer manages this DNS record");
			setOpen(false);
			onChanged();
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error updating the domain",
			);
		} finally {
			setIsUnlinking(false);
		}
	};

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<button
					type="button"
					className={cn(
						"inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-border px-2 text-xs hover:bg-accent",
						status.tone,
					)}
				>
					{dns?.status === "pending" ? (
						<Loader2 className="size-3 animate-spin" />
					) : (
						<span className="size-1.5 rounded-full bg-current" />
					)}
					{label}
				</button>
			</PopoverTrigger>
			<PopoverContent align="end" className="w-80 text-sm">
				<div className="flex flex-col gap-3">
					<div className="flex flex-col gap-1">
						<p className="font-medium">DNS record</p>
						<p className="text-xs text-muted-foreground">
							{providerName ?? "DNS provider"}
							{dns?.zoneName ? ` · zone ${dns.zoneName}` : ""}
						</p>
					</div>
					{record && (
						<div className="rounded-md bg-muted px-3 py-2 font-mono text-xs">
							A {record.name} → {record.content}
						</div>
					)}
					{dns?.status === "adopted" && (
						<p className="text-xs text-muted-foreground">
							The record existed before. Dokploy keeps it pointed at the server
							but never deletes it.
						</p>
					)}
					{dns?.status === "covered" && (
						<p className="text-xs text-muted-foreground">
							A wildcard record already points this host to the server.
						</p>
					)}
					{dns?.error && (
						<p
							className={cn(
								"text-xs",
								dns.status === "conflict"
									? "text-yellow-600 dark:text-yellow-500"
									: "text-destructive",
							)}
						>
							{dns.error}
						</p>
					)}
					{dns?.syncedAt && (
						<p className="text-xs text-muted-foreground">
							Last synced {new Date(dns.syncedAt).toLocaleString()}
						</p>
					)}
					{canManage && (
						<div className="flex flex-wrap gap-2">
							<Button
								size="xs"
								variant="outline"
								onClick={() => sync()}
								isLoading={isPending}
							>
								<RefreshCw className="size-3" /> Sync now
							</Button>
							{dns?.status === "conflict" && dns.replaceable && (
								<Button
									size="xs"
									variant="destructive"
									onClick={() => sync(true)}
									isLoading={isPending}
								>
									Replace existing record
								</Button>
							)}
						</div>
					)}
					{canManage && (
						<div className="flex flex-col gap-2 border-t border-border pt-3">
							<p className="text-xs text-muted-foreground">Stop managing</p>
							<div className="flex flex-wrap gap-2">
								{record?.managed && (
									<Button
										size="xs"
										variant="outline"
										onClick={() => stopManaging(true)}
										isLoading={isUnlinking}
									>
										Delete the record
									</Button>
								)}
								<Button
									size="xs"
									variant="ghost"
									onClick={() => stopManaging(false)}
									isLoading={isUnlinking}
								>
									Keep the record
								</Button>
							</div>
						</div>
					)}
				</div>
			</PopoverContent>
		</Popover>
	);
};
