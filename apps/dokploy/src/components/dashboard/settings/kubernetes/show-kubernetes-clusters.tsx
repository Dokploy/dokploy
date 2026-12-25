import { Ship, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { AddKubernetesCluster } from "./add-kubernetes-cluster";
import { ClusterNetworking } from "./cluster-networking";

export const ShowKubernetesClusters = () => {
	const { data, isPending, refetch } = api.kubernetesCluster.all.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const remove = api.kubernetesCluster.remove.useMutation();

	if (isPending) return <ListLoader />;

	if (!data?.length) {
		return (
			<EmptyState
				icon={Ship}
				title="No clusters yet"
				description="Connect a Kubernetes cluster, then deploy to it from any project with Create → Kubernetes."
				action={permissions?.kubernetes.create && <AddKubernetesCluster />}
			/>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center justify-between gap-3">
				<p className="text-xs text-muted-foreground">
					Deploy to a cluster from any project with Create → Kubernetes.
				</p>
				{permissions?.kubernetes.create && <AddKubernetesCluster />}
			</div>
			<RowList>
				{data.map((cluster) => (
					<Row
						key={cluster.kubernetesClusterId}
						title={<span className="truncate">{cluster.name}</span>}
						meta={`${cluster.apiServer} · ${cluster.namespace}`}
						actions={
							<>
								{permissions?.kubernetes.create && (
									<ClusterNetworking cluster={cluster} />
								)}
								{permissions?.kubernetes.delete && (
									<DialogAction
										title="Remove cluster"
										description={`Remove ${cluster.name} from Dokploy? The cluster itself is not touched.`}
										type="destructive"
										onClick={async () => {
											await remove
												.mutateAsync({
													kubernetesClusterId: cluster.kubernetesClusterId,
												})
												.then(() => {
													toast.success("Cluster removed");
													refetch();
												})
												.catch((error) => toast.error(error.message));
										}}
									>
										<Button
											variant="ghost"
											size="icon-sm"
											className="text-muted-foreground hover:text-destructive"
											aria-label="Remove"
										>
											<Trash2 className="size-3.5" />
										</Button>
									</DialogAction>
								)}
							</>
						}
					/>
				))}
			</RowList>
		</div>
	);
};
