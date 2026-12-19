import { Link } from "@tanstack/react-router";
import { MoreHorizontal, Network, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ShowNodeApplications } from "~/components/dashboard/swarm/applications/show-applications";
import { ShowNodeConfig } from "~/components/dashboard/swarm/details/show-node-config";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Skeleton } from "~/components/ui/skeleton";
import { api } from "~/utils/api";
import { AddNode } from "./add-node";
import { ShowNodeData } from "./show-node-data";

interface Props {
	serverId?: string;
}

export const ShowNodes = ({ serverId }: Props) => {
	const { data, isPending, refetch } = api.cluster.getNodes.useQuery({
		serverId,
	});
	const { data: registry } = api.registry.all.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

	const { mutateAsync: deleteNode } = api.cluster.removeWorker.useMutation();

	const haveAtLeastOneRegistry = !!(registry && registry?.length > 0);
	const canAdd = !!permissions?.server.create;
	const readyCount =
		data?.filter((node) => node.Status.State === "ready").length ?? 0;
	const managerCount =
		data?.filter((node) => node.Spec.Role === "manager").length ?? 0;

	return (
		<div className="flex w-full flex-col gap-3">
			<div className="flex flex-wrap items-center gap-2">
				<div className="mr-auto flex flex-wrap items-baseline gap-x-5 gap-y-1">
					{[
						[data?.length ?? 0, data?.length === 1 ? "node" : "nodes"],
						[`${readyCount}/${data?.length ?? 0}`, "ready"],
						[`${managerCount}/${data?.length ?? 0}`, "managers"],
					].map(([value, label]) => (
						<span key={label} className="flex items-baseline gap-1.5">
							{isPending ? (
								<Skeleton className="h-5 w-6 self-center" />
							) : (
								<span className="text-lg font-medium tabular-nums">
									{value}
								</span>
							)}
							<span className="text-xs text-muted-foreground">{label}</span>
						</span>
					))}
				</div>
				{canAdd && (
					<>
						<AddNode
							serverId={serverId}
							kind="worker"
							disabled={!haveAtLeastOneRegistry}
						/>
						<AddNode
							serverId={serverId}
							kind="manager"
							disabled={!haveAtLeastOneRegistry}
						/>
					</>
				)}
			</div>
			{registry && !haveAtLeastOneRegistry && (
				<p className="rounded-md border border-yellow-600/30 dark:border-yellow-500/30 bg-yellow-600/5 dark:bg-yellow-500/5 px-3 py-2 text-xs text-muted-foreground">
					New nodes pull images from a registry.{" "}
					<Link
						to="/settings/$section"
						params={{ section: "registry" }}
						className="font-medium text-foreground underline-offset-2 hover:underline"
					>
						Add a registry
					</Link>{" "}
					to add workers or managers.
				</p>
			)}
			{isPending ? (
				<ListLoader rows={2} />
			) : !data?.length ? (
				<EmptyState
					icon={Network}
					title="No swarm nodes"
					description="Swarm isn't initialized on this server yet."
				/>
			) : (
				<RowList>
					{data.map((node) => {
						const isManager = node.Spec.Role === "manager";
						const ready = node.Status.State === "ready";
						return (
							<Row
								key={node.ID}
								title={
									<>
										<span className="truncate">
											{node.Description.Hostname}
										</span>
										<span className="shrink-0 text-xs font-normal text-muted-foreground">
											{node.ManagerStatus?.Leader
												? "Leader"
												: isManager
													? "Manager"
													: "Worker"}
										</span>
									</>
								}
								meta={[
									`Engine ${node.Description.Engine.EngineVersion}`,
									node.Spec.Availability,
									node.Status.Addr,
								]
									.filter(Boolean)
									.join(" · ")}
								status={
									<StatusPill tone={ready ? "success" : "error"}>
										{node.Status.State}
									</StatusPill>
								}
								actions={
									<>
										<ShowNodeConfig nodeId={node.ID} serverId={serverId} />
										<ShowNodeApplications serverId={serverId} />
										<DropdownMenu>
											<DropdownMenuTrigger asChild>
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-muted-foreground"
													aria-label="Node actions"
												>
													<MoreHorizontal className="size-3.5" />
												</Button>
											</DropdownMenuTrigger>
											<DropdownMenuContent align="end">
												<ShowNodeData data={node} />
												{!node?.ManagerStatus?.Leader &&
													permissions?.server.delete && (
														<DialogAction
															title="Remove node"
															description="The node leaves the cluster and its services move to other nodes."
															type="destructive"
															onClick={async () => {
																await deleteNode({ nodeId: node.ID, serverId })
																	.then(() => {
																		refetch();
																		toast.success("Node removed");
																	})
																	.catch(() => {
																		toast.error("Error removing node");
																	});
															}}
														>
															<DropdownMenuItem
																className="text-destructive focus:text-destructive"
																onSelect={(e) => e.preventDefault()}
															>
																<Trash2 />
																Remove
															</DropdownMenuItem>
														</DialogAction>
													)}
											</DropdownMenuContent>
										</DropdownMenu>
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
