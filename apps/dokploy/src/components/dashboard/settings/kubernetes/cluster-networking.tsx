import { Globe } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { api, type RouterOutputs } from "~/utils/api";

export const ClusterNetworking = ({
	cluster,
}: {
	cluster: RouterOutputs["kubernetesCluster"]["all"][number];
}) => {
	const utils = api.useUtils();
	const [isOpen, setIsOpen] = useState(false);
	const [ingressClass, setIngressClass] = useState(cluster.ingressClass ?? "");
	const [clusterIssuer, setClusterIssuer] = useState(
		cluster.clusterIssuer ?? "",
	);
	const update = api.kubernetesCluster.update.useMutation();

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				<Button
					variant="ghost"
					size="icon-sm"
					className="text-muted-foreground"
					aria-label="Networking"
				>
					<Globe className="size-3.5" />
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>Networking</DialogTitle>
					<DialogDescription>
						Each service picks up changes on its next deploy.
					</DialogDescription>
				</DialogHeader>
				<form
					id="cluster-networking"
					className="grid gap-4"
					onSubmit={async (event) => {
						event.preventDefault();
						await update
							.mutateAsync({
								kubernetesClusterId: cluster.kubernetesClusterId,
								ingressClass: ingressClass.trim() || null,
								clusterIssuer: clusterIssuer.trim() || null,
							})
							.then(() => {
								toast.success("Networking saved");
								utils.kubernetesCluster.all.invalidate();
								setIsOpen(false);
							})
							.catch((error) => toast.error(error.message));
					}}
				>
					<div className="flex flex-col gap-2">
						<Label htmlFor="ingress-class">Ingress class</Label>
						<Input
							id="ingress-class"
							placeholder="Cluster default"
							value={ingressClass}
							onChange={(e) => setIngressClass(e.target.value)}
						/>
					</div>
					<div className="flex flex-col gap-2">
						<Label htmlFor="cluster-issuer">Cluster issuer</Label>
						<Input
							id="cluster-issuer"
							placeholder="letsencrypt"
							value={clusterIssuer}
							onChange={(e) => setClusterIssuer(e.target.value)}
						/>
						<p className="text-xs text-muted-foreground">
							The cert-manager ClusterIssuer that creates HTTPS certificates.
						</p>
					</div>
				</form>
				<DialogFooter>
					<Button
						type="submit"
						form="cluster-networking"
						isLoading={update.isPending}
					>
						Save
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
