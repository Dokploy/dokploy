import { useNavigate } from "@tanstack/react-router";
import {
	Cpu,
	MoreHorizontal,
	Pencil,
	Settings,
	Terminal,
	Trash2,
} from "lucide-react";
import { useState } from "react";
import { ShowStorageActions } from "~/components/dashboard/settings/servers/actions/show-storage-actions";
import { ShowTraefikActions } from "~/components/dashboard/settings/servers/actions/show-traefik-actions";
import { DeleteServerModal } from "~/components/dashboard/settings/servers/delete-server-modal";
import { GPUSupport } from "~/components/dashboard/settings/servers/gpu-support";
import { HandleServers } from "~/components/dashboard/settings/servers/handle-servers";
import { SetupServer } from "~/components/dashboard/settings/servers/setup-server";
import { TerminalModal } from "~/components/dashboard/settings/web-server/terminal-modal";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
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
	const navigate = useNavigate();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [dialog, setDialog] = useState<
		"setup" | "gpu" | "edit" | "delete" | null
	>(null);
	const isBuildServer = server.serverType === "build";
	const closeDialog = (open: boolean) => {
		if (!open) setDialog(null);
	};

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
				<>
					<ShowTraefikActions serverId={server.serverId} />
					<ShowStorageActions serverId={server.serverId} />
				</>
			)}
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						variant="outline"
						size="icon"
						aria-label="More server actions"
						className="text-muted-foreground"
					>
						<MoreHorizontal className="size-4" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-48">
					{server.serverStatus === "active" && (
						<DropdownMenuItem onSelect={() => setDialog("setup")}>
							<Settings className="text-muted-foreground" />
							Setup server
						</DropdownMenuItem>
					)}
					{server.serverStatus === "active" &&
						server.sshKeyId &&
						!isBuildServer && (
							<DropdownMenuItem onSelect={() => setDialog("gpu")}>
								<Cpu className="text-muted-foreground" />
								GPU setup
							</DropdownMenuItem>
						)}
					<DropdownMenuItem onSelect={() => setDialog("edit")}>
						<Pencil className="text-muted-foreground" />
						Edit server
					</DropdownMenuItem>
					{permissions?.server.delete && !server.isCloudServer && (
						<>
							<DropdownMenuSeparator />
							<DropdownMenuItem
								onSelect={() => setDialog("delete")}
								className="text-destructive focus:text-destructive"
							>
								<Trash2 />
								Delete server
							</DropdownMenuItem>
						</>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
			{dialog === "setup" && (
				<SetupServer
					serverId={server.serverId}
					open
					onOpenChange={closeDialog}
				/>
			)}
			<Dialog open={dialog === "gpu"} onOpenChange={closeDialog}>
				<DialogContent className="sm:max-w-2xl">
					<DialogHeader>
						<DialogTitle>GPU setup</DialogTitle>
					</DialogHeader>
					<GPUSupport serverId={server.serverId} />
				</DialogContent>
			</Dialog>
			<HandleServers
				serverId={server.serverId}
				open={dialog === "edit"}
				onOpenChange={closeDialog}
			/>
			<DeleteServerModal
				serverId={server.serverId}
				serverName={server.name}
				open={dialog === "delete"}
				onOpenChange={closeDialog}
				onDeleted={() => navigate({ to: "/infrastructure" })}
			/>
		</>
	);
};
