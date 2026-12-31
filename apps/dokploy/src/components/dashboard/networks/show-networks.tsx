"use client";

import type { inferRouterOutputs } from "@trpc/server";
import { Network, RotateCcw, ShieldCheck, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import type { AppRouter } from "@/server/api/root";
import { HandleNetwork } from "~/components/dashboard/networks/handle-network";
import { ShowNetworkConfig } from "~/components/dashboard/networks/show-network-config";
import { SyncNetworks } from "~/components/dashboard/networks/sync-networks";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

type NetworkRow = inferRouterOutputs<AppRouter>["network"]["all"][number];

interface Props {
	/** Selected server; undefined shows the local Dokploy server */
	serverId?: string;
}

const getIpamEntries = (row: NetworkRow) =>
	(row.ipam?.config ?? []).filter((c) => c.subnet || c.gateway || c.ipRange);

export const ShowNetworks = ({ serverId }: Props) => {
	const utils = api.useUtils();
	const [verified, setVerified] = useState(false);
	const [globalFilter, setGlobalFilter] = useState("");
	const [driverFilter, setDriverFilter] = useState<string>("all");

	const { data: networks, isLoading } = api.network.all.useQuery({ serverId });
	const { mutateAsync: removeNetwork } = api.network.remove.useMutation();
	const recreateMutation = api.network.recreate.useMutation();

	// Same query the Sync dialog uses; "missing" tells us which records
	// no longer have a real network in Docker
	const {
		data: syncStatus,
		isFetching: isVerifying,
		refetch: refetchVerify,
	} = api.network.networksToSync.useQuery({ serverId }, { enabled: verified });

	const missingIds = useMemo(
		() => new Set(syncStatus?.missing.map((m) => m.networkId) ?? []),
		[syncStatus],
	);

	const onVerify = async () => {
		setVerified(true);
		const { data: result, error } = await refetchVerify();
		if (error) {
			toast.error("Error verifying networks", {
				description: error.message,
			});
			return;
		}
		if (!result) return;
		if (result.missing.length === 0) {
			toast.success("All networks exist in Docker");
		} else {
			toast.warning(
				`${result.missing.length} network(s) no longer exist in Docker`,
			);
		}
	};

	const filteredData = useMemo(() => {
		let list = networks ?? [];
		if (driverFilter !== "all") {
			list = list.filter((n) => n.driver === driverFilter);
		}
		if (globalFilter.trim()) {
			const query = globalFilter.toLowerCase();
			list = list.filter(
				(n) =>
					n.name.toLowerCase().includes(query) ||
					(n.ipam?.config ?? []).some(
						(c) =>
							c.subnet?.toLowerCase().includes(query) ||
							c.gateway?.toLowerCase().includes(query) ||
							c.ipRange?.toLowerCase().includes(query),
					),
			);
		}
		return list;
	}, [networks, driverFilter, globalFilter]);

	const recreate = async (network: NetworkRow) => {
		try {
			await recreateMutation.mutateAsync({ networkId: network.networkId });
			toast.success(`Network "${network.name}" recreated in Docker`);
			await utils.network.networksToSync.invalidate();
		} catch (error) {
			toast.error("Error recreating network", {
				description: error instanceof Error ? error.message : "Unknown error",
			});
		}
	};

	const remove = async (network: NetworkRow) => {
		try {
			await removeNetwork({ networkId: network.networkId });
			toast.success("Network deleted");
			await utils.network.all.invalidate();
			await utils.network.networksToSync.invalidate();
		} catch (error) {
			toast.error("Error deleting network", {
				description: error instanceof Error ? error.message : "Unknown error",
			});
		}
	};

	const sorted = [...filteredData].sort(
		(a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
	);

	return (
		<div className="flex w-full flex-col gap-3">
			<div className="flex flex-wrap items-center gap-2 max-sm:grid max-sm:grid-cols-2">
				{!!networks?.length && (
					<>
						<div className="w-full max-w-xs max-sm:col-span-2 max-sm:max-w-none">
							<Input
								placeholder="Search by name, subnet or gateway"
								value={globalFilter}
								onChange={(e) => setGlobalFilter(e.target.value)}
							/>
						</div>
						<Select value={driverFilter} onValueChange={setDriverFilter}>
							<SelectTrigger className="w-[140px] max-sm:w-full">
								<SelectValue placeholder="Driver" />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">All drivers</SelectItem>
								<SelectItem value="bridge">bridge</SelectItem>
								<SelectItem value="overlay">overlay</SelectItem>
							</SelectContent>
						</Select>
					</>
				)}
				<div
					className={cn(
						"ml-auto flex items-center gap-2 max-sm:contents max-sm:*:h-10",
						// On phones the add button sits next to the driver filter, above the other two.
						!!networks?.length && "max-sm:[&>:not(:last-child)]:order-1",
					)}
				>
					{!!networks?.length && (
						<Button
							variant="outline"
							size="sm"
							isLoading={isVerifying}
							onClick={onVerify}
						>
							<ShieldCheck className="size-3.5" />
							Verify
						</Button>
					)}
					<SyncNetworks serverId={serverId} />
					<HandleNetwork serverId={serverId} />
				</div>
			</div>

			{isLoading ? (
				<ListLoader rows={3} />
			) : !networks?.length ? (
				<EmptyState
					icon={Network}
					title="No networks yet"
					description="Create a Docker network, or sync the ones that already exist on this server."
				/>
			) : !sorted.length ? (
				<p className="app-sheet px-4 py-6 text-center text-sm text-muted-foreground">
					No networks match your filters.
				</p>
			) : (
				<RowList>
					{sorted.map((network) => {
						const subnet = getIpamEntries(network)[0];
						const missing = missingIds.has(network.networkId);
						return (
							<Row
								key={network.networkId}
								nowrap={!missing}
								title={
									<>
										<span className="truncate">{network.name}</span>
										<span className="shrink-0 text-xs font-normal text-muted-foreground">
											{network.driver === "overlay" ? "swarm" : "local"}
										</span>
									</>
								}
								meta={[
									network.driver,
									subnet?.subnet ?? "auto subnet",
									subnet?.gateway && `gw ${subnet.gateway}`,
									network.internal && "internal",
									network.attachable && "attachable",
								]
									.filter(Boolean)
									.join(" · ")}
								status={
									verified && syncStatus ? (
										<StatusPill tone={missing ? "error" : "success"}>
											{missing ? "Missing" : "In sync"}
										</StatusPill>
									) : null
								}
								actions={
									<>
										{verified && missing && (
											<Button
												variant="outline"
												size="sm"
												isLoading={recreateMutation.isPending}
												onClick={() => recreate(network)}
											>
												<RotateCcw className="size-3.5" />
												Recreate
											</Button>
										)}
										<ShowNetworkConfig
											networkId={network.networkId}
											networkName={network.name}
										/>
										<DialogAction
											type="destructive"
											title="Delete network"
											description={`The network "${network.name}" will be removed from Docker and Dokploy. This action cannot be undone.`}
											onClick={() => remove(network)}
										>
											<Button
												variant="ghost"
												size="icon-sm"
												className="text-muted-foreground hover:text-destructive"
												aria-label="Delete network"
											>
												<Trash2 className="size-3.5" />
											</Button>
										</DialogAction>
									</>
								}
							/>
						);
					})}
				</RowList>
			)}
		</div>
	);
};
