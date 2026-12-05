import { Activity, Pencil, ShieldCheck, Trash2 } from "lucide-react";
import { ShowServerActions } from "~/components/dashboard/settings/servers/actions/show-server-actions";
import { DeleteServerModal } from "~/components/dashboard/settings/servers/delete-server-modal";
import { HandleServers } from "~/components/dashboard/settings/servers/handle-servers";
import { ShowServerSecurity } from "~/components/dashboard/settings/servers/security/show-server-security";
import { SetupServer } from "~/components/dashboard/settings/servers/setup-server";
import { TerminalModal } from "~/components/dashboard/settings/web-server/terminal-modal";
import { Button } from "~/components/ui/button";
import type { RouterOutputs } from "~/utils/api";
import { api } from "~/utils/api";

interface Props {
	server: RouterOutputs["server"]["all"][number];
}

export const RemoteServerActions = ({ server }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const hasSshKey = !!server.sshKeyId;
	const isBuildServer = server.serverType === "build";

	if (server.serverStatus !== "active") {
		return null;
	}

	return (
		<div className="flex flex-wrap gap-2">
			{hasSshKey && permissions?.server.terminal && (
				<TerminalModal serverId={server.serverId} asButton>
					<Button variant="outline" className="h-[38px] px-3 text-[13px]">
						Open Terminal
					</Button>
				</TerminalModal>
			)}
			<SetupServer serverId={server.serverId}>
				<Button variant="outline" className="h-[38px] px-3 text-[13px]">
					Setup Server
				</Button>
			</SetupServer>
			{hasSshKey && !isBuildServer && (
				<ShowServerActions serverId={server.serverId}>
					<Button
						variant="outline"
						size="icon"
						aria-label="Web server actions"
						title="Web server actions"
						className="size-[38px] text-v2-muted"
					>
						<Activity className="size-4" />
					</Button>
				</ShowServerActions>
			)}
			{hasSshKey && permissions?.server.read && (
				<ShowServerSecurity serverId={server.serverId}>
					<Button
						variant="outline"
						size="icon"
						aria-label="Security"
						title="Security"
						className="size-[38px] text-v2-muted"
					>
						<ShieldCheck className="size-4" />
					</Button>
				</ShowServerSecurity>
			)}
			<HandleServers serverId={server.serverId}>
				<Button
					variant="outline"
					size="icon"
					aria-label="Edit server"
					title="Edit server"
					className="size-[38px] text-v2-muted"
				>
					<Pencil className="size-4" />
				</Button>
			</HandleServers>
			{permissions?.server.delete && !server.isCloudServer && (
				<DeleteServerModal serverId={server.serverId} serverName={server.name}>
					<Button
						variant="outline"
						size="icon"
						aria-label="Delete server"
						title="Delete server"
						className="size-[38px] text-v2-err hover:text-v2-err"
					>
						<Trash2 className="size-4" />
					</Button>
				</DeleteServerModal>
			)}
		</div>
	);
};
