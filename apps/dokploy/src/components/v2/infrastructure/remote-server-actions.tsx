import { MoreHorizontal, Terminal } from "lucide-react";
import { ShowServerActions } from "~/components/dashboard/settings/servers/actions/show-server-actions";
import { ShowStorageActions } from "~/components/dashboard/settings/servers/actions/show-storage-actions";
import { DeleteServerModal } from "~/components/dashboard/settings/servers/delete-server-modal";
import { HandleServers } from "~/components/dashboard/settings/servers/handle-servers";
import { ShowServerSecurity } from "~/components/dashboard/settings/servers/security/show-server-security";
import { SetupServer } from "~/components/dashboard/settings/servers/setup-server";
import { ShowMonitoringModal } from "~/components/dashboard/settings/servers/show-monitoring-modal";
import { TerminalModal } from "~/components/dashboard/settings/web-server/terminal-modal";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { api, type RouterOutputs } from "~/utils/api";

interface Props {
	server: RouterOutputs["server"]["one"];
}

export const RemoteServerActions = ({ server }: Props) => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const isBuildServer = server.serverType === "build";
	const keepMenuOpen = (event: Event) => event.preventDefault();

	return (
		<>
			{server.sshKeyId && permissions?.server.terminal && (
				<TerminalModal serverId={server.serverId} asButton>
					<Button variant="outline">
						<Terminal className="size-4" />
						Open Terminal
					</Button>
				</TerminalModal>
			)}
			{server.sshKeyId && !isBuildServer && (
				<ShowStorageActions serverId={server.serverId} />
			)}
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						variant="outline"
						size="icon"
						aria-label="More server actions"
						className="text-v2-muted"
					>
						<MoreHorizontal className="size-4" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-56">
					{server.serverStatus === "active" && (
						<SetupServer serverId={server.serverId}>
							<DropdownMenuItem onSelect={keepMenuOpen}>
								Setup server
							</DropdownMenuItem>
						</SetupServer>
					)}
					<HandleServers serverId={server.serverId} />
					{server.sshKeyId && !isBuildServer && (
						<ShowServerActions serverId={server.serverId} />
					)}
					{server.sshKeyId && (
						<ShowServerSecurity serverId={server.serverId}>
							<DropdownMenuItem onSelect={keepMenuOpen}>
								Security
							</DropdownMenuItem>
						</ShowServerSecurity>
					)}
					{isCloud && server.sshKeyId && !isBuildServer && (
						<ShowMonitoringModal
							url={`http://${server.ipAddress}:${server.metricsConfig?.server?.port}/metrics`}
							token={server.metricsConfig?.server?.token}
						>
							<DropdownMenuItem onSelect={keepMenuOpen}>
								Monitoring
							</DropdownMenuItem>
						</ShowMonitoringModal>
					)}
					{permissions?.server.delete && !server.isCloudServer && (
						<>
							<DropdownMenuSeparator />
							<DeleteServerModal
								serverId={server.serverId}
								serverName={server.name}
							>
								<DropdownMenuItem
									onSelect={keepMenuOpen}
									className="text-destructive focus:text-destructive"
								>
									Delete server
								</DropdownMenuItem>
							</DeleteServerModal>
						</>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
		</>
	);
};
