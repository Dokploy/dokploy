import { Loader2, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { api } from "~/utils/api";
import { ServerServicesList, useServerServices } from "./server-services-list";

interface Props {
	serverId: string;
	serverName: string;
	children?: React.ReactNode;
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
}

export const DeleteServerModal = ({
	serverId,
	serverName,
	children,
	open: controlledOpen,
	onOpenChange,
}: Props) => {
	const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
	const [uninstall, setUninstall] = useState(false);
	const open = controlledOpen ?? uncontrolledOpen;
	const setOpen = (next: boolean) => {
		(onOpenChange ?? setUncontrolledOpen)(next);
		if (!next) setUninstall(false);
	};
	const utils = api.useUtils();

	const { services, isLoading, deletingId, deleteService } = useServerServices(
		serverId,
		open,
	);
	const { mutateAsync: deleteServer, isPending: isDeletingServer } =
		api.server.remove.useMutation();

	const canDelete = (services?.length ?? 0) === 0;

	const handleDeleteServer = async () => {
		try {
			const result = await deleteServer({ serverId, uninstall });
			toast.success(`Server ${serverName} deleted successfully`);
			if (result?.vectorAgentRemovalWarning) {
				toast.error(
					`Couldn't reach this host to remove the Vector logs and metrics agent; if it was deployed it may still be running: ${result.vectorAgentRemovalWarning}`,
				);
			}
			// The infrastructure page redirects once these lists drop the server.
			await Promise.all([
				utils.server.withSSHKey.invalidate(),
				utils.server.buildServers.invalidate(),
			]);
			setOpen(false);
			utils.server.invalidate();
		} catch (error: any) {
			toast.error(error.message);
		}
	};

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			{children && <DialogTrigger asChild>{children}</DialogTrigger>}
			<DialogContent
				className="max-w-lg"
				onCloseAutoFocus={(e) => e.preventDefault()}
			>
				<DialogHeader>
					<DialogTitle>Delete Server</DialogTitle>
					<DialogDescription>
						This will permanently delete "{serverName}" and all associated data.
					</DialogDescription>
				</DialogHeader>

				{isLoading ? (
					<div className="flex justify-center py-6">
						<Loader2 className="size-5 animate-spin text-muted-foreground" />
					</div>
				) : canDelete ? (
					<div className="flex flex-col gap-3">
						<AlertBlock type="info">
							No services are associated with this server. You can delete it
							safely.
						</AlertBlock>
						<label
							htmlFor="delete-server-uninstall"
							className="flex items-start gap-2 text-sm"
						>
							<Checkbox
								id="delete-server-uninstall"
								className="mt-0.5"
								checked={uninstall}
								disabled={isDeletingServer}
								onCheckedChange={(checked) => setUninstall(checked === true)}
							/>
							<span className="flex flex-col gap-1">
								Also uninstall Dokploy from the server
								<span className="text-muted-foreground">
									Removes Traefik, the monitoring agents, sandboxes, the Dokploy
									network and everything in /etc/dokploy, including
									certificates. Leaves Docker Swarm if nothing else uses it.
									Docker, the build tools, volumes and the SSH key stay.
								</span>
							</span>
						</label>
					</div>
				) : (
					<div className="flex flex-col gap-3">
						<AlertBlock type="warning">
							This server has {services?.length} service
							{services?.length === 1 ? "" : "s"} associated. Delete them before
							removing the server.
						</AlertBlock>
						<ServerServicesList
							services={services ?? []}
							deletingId={deletingId}
							onDelete={deleteService}
						/>
					</div>
				)}

				<DialogFooter>
					<Button variant="secondary" onClick={() => setOpen(false)}>
						Cancel
					</Button>
					<Button
						variant="destructive"
						disabled={!canDelete}
						isLoading={isDeletingServer}
						onClick={handleDeleteServer}
					>
						<Trash2 />
						Delete Server
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
