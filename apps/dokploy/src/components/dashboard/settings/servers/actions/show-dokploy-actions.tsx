import { Eye, RefreshCw, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { UpdateServerIp } from "~/components/dashboard/settings/web-server/update-server-ip";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { api } from "~/utils/api";
import { ShowModalLogs } from "../../web-server/show-modal-logs";
import { TerminalModal } from "../../web-server/terminal-modal";
import { TogglePanelPort } from "../../web-server/toggle-panel-port";
import { GPUSupportModal } from "../gpu-support-modal";

export const ShowDokployActions = () => {
	const { mutateAsync: reloadServer, isPending } =
		api.settings.reloadServer.useMutation();

	const { mutateAsync: cleanAllDeploymentQueue } =
		api.settings.cleanAllDeploymentQueue.useMutation();

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild disabled={isPending}>
				<Button isLoading={isPending} variant="outline">
					Server
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent className="w-56" align="start">
				<DropdownMenuLabel>Actions</DropdownMenuLabel>
				<DropdownMenuSeparator />
				<DropdownMenuGroup>
					<DropdownMenuItem
						onClick={async () => {
							await reloadServer()
								.then(async () => {
									toast.success("Server Reloaded");
								})
								.catch(() => {
									toast.success("Server Reloaded");
								});
						}}
						className="cursor-pointer"
					>
						<RefreshCw className="text-muted-foreground" />
						<span>Reload</span>
					</DropdownMenuItem>
					<TerminalModal serverId="local">
						<span>Terminal</span>
					</TerminalModal>
					<ShowModalLogs appName="dokploy">
						<DropdownMenuItem
							className="cursor-pointer"
							onSelect={(e) => e.preventDefault()}
						>
							<Eye className="text-muted-foreground" />
							View Logs
						</DropdownMenuItem>
					</ShowModalLogs>
					<GPUSupportModal />
					<UpdateServerIp>
						<DropdownMenuItem
							className="cursor-pointer"
							onSelect={(e) => e.preventDefault()}
						>
							<Save className="text-muted-foreground" />
							Update Server IP
						</DropdownMenuItem>
					</UpdateServerIp>
					<TogglePanelPort />

					<DialogAction
						title="Clean the deployment queue?"
						description="Removes every queued deployment. Deployments already running are not affected."
						type="destructive"
						onClick={async () => {
							await cleanAllDeploymentQueue()
								.then(() => {
									toast.success("Deployment queue cleaned");
								})
								.catch(() => {
									toast.error("Error cleaning deployment queue");
								});
						}}
					>
						<DropdownMenuItem
							className="cursor-pointer"
							onSelect={(e) => e.preventDefault()}
						>
							<Trash2 className="text-muted-foreground" />
							Clean all deployment queue
						</DropdownMenuItem>
					</DialogAction>
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
};
