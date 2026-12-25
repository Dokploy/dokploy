import { Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CreateMenuItemContent } from "~/components/dashboard/project/create-menu-item";
import { KubernetesIcon } from "~/components/icons/kubernetes-icon";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";
import { useCanBuildLocally } from "~/utils/hooks/use-service";

interface Props {
	environmentId: string;
	trigger?: React.ReactNode;
	onClose?: () => void;
}

export const AddKubernetes = ({ environmentId, trigger, onClose }: Props) => {
	const utils = api.useUtils();
	const navigate = useNavigate();
	const [visible, setVisible] = useState(false);
	const [name, setName] = useState("");
	const [clusterId, setClusterId] = useState("");
	const [serverId, setServerId] = useState("");
	const { data: clusters } = api.kubernetesCluster.all.useQuery();
	const { data: servers } = api.server.withSSHKey.useQuery();
	const canBuildLocally = useCanBuildLocally();
	const create = api.kubernetes.create.useMutation();
	const kubernetesClusterId = clusterId || clusters?.[0]?.kubernetesClusterId;

	const wasOpen = useRef(false);
	useEffect(() => {
		if (wasOpen.current && !visible) onClose?.();
		wasOpen.current = visible;
	}, [visible, onClose]);

	const onSubmit = async (event: React.FormEvent) => {
		event.preventDefault();
		if (!kubernetesClusterId) return;
		await create
			.mutateAsync({
				name: name.trim(),
				environmentId,
				kubernetesClusterId,
				serverId: serverId && serverId !== "dokploy" ? serverId : undefined,
			})
			.then(async ({ kubernetesId }) => {
				toast.success("Service Created");
				setName("");
				setVisible(false);
				await utils.environment.one.invalidate({ environmentId });
				navigate({
					to: ".",
					search: (prev) => ({
						...prev,
						service: kubernetesId,
						tab: "general",
					}),
				});
			})
			.catch((error) => toast.error(error.message));
	};

	return (
		<Dialog open={visible} onOpenChange={setVisible}>
			{trigger ? (
				<DialogTrigger asChild>{trigger}</DialogTrigger>
			) : (
				<DialogTrigger className="w-full">
					<DropdownMenuItem
						className="w-full cursor-pointer"
						onSelect={(e) => e.preventDefault()}
					>
						<CreateMenuItemContent icon={KubernetesIcon} label="Kubernetes" />
					</DropdownMenuItem>
				</DialogTrigger>
			)}
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>New Kubernetes application</DialogTitle>
				</DialogHeader>
				{clusters?.length ? (
					<form onSubmit={onSubmit} className="flex flex-col gap-4">
						<div className="flex flex-col gap-2">
							<Label htmlFor="kubernetes-name">Name</Label>
							<Input
								id="kubernetes-name"
								autoFocus
								placeholder="Frontend"
								value={name}
								onChange={(e) => setName(e.target.value)}
							/>
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor="kubernetes-cluster">Cluster</Label>
							<Select value={kubernetesClusterId} onValueChange={setClusterId}>
								<SelectTrigger id="kubernetes-cluster">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{clusters.map((cluster) => (
										<SelectItem
											key={cluster.kubernetesClusterId}
											value={cluster.kubernetesClusterId}
										>
											{cluster.name}
											<span className="ml-2 text-xs text-muted-foreground">
												{cluster.namespace}
											</span>
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						{(!canBuildLocally || !!servers?.length) && (
							<div className="flex flex-col gap-2">
								<Label htmlFor="kubernetes-server">Build on</Label>
								<Select
									value={serverId || (canBuildLocally ? "dokploy" : "")}
									onValueChange={setServerId}
								>
									<SelectTrigger id="kubernetes-server">
										<SelectValue placeholder="Select a server" />
									</SelectTrigger>
									<SelectContent>
										{canBuildLocally && (
											<SelectItem value="dokploy">Dokploy</SelectItem>
										)}
										{servers?.map((server) => (
											<SelectItem key={server.serverId} value={server.serverId}>
												{server.name}
												<span className="ml-2 text-xs text-muted-foreground">
													{server.ipAddress}
												</span>
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
						)}
						<DialogFooter>
							<Button
								type="submit"
								isLoading={create.isPending}
								disabled={!name.trim() || (!canBuildLocally && !serverId)}
							>
								<Plus />
								Create
							</Button>
						</DialogFooter>
					</form>
				) : (
					<p className="text-sm text-muted-foreground">
						Connect a cluster first in{" "}
						<Link
							to="/settings/$section"
							params={{ section: "kubernetes" }}
							className="text-foreground underline"
						>
							Settings
						</Link>
						.
					</p>
				)}
			</DialogContent>
		</Dialog>
	);
};
