import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { HandleServers } from "~/components/dashboard/settings/servers/handle-servers";
import { cn } from "~/lib/utils";

interface Props {
	servers: {
		serverId: string;
		name: string;
		ipAddress: string;
		serverType?: string;
		serverStatus?: string;
	}[];
	selectedId?: string;
	showLocal: boolean;
	localIp?: string;
	canCreate: boolean;
}

export const ServerList = ({
	servers,
	selectedId,
	showLocal,
	localIp,
	canCreate,
}: Props) => (
	<nav
		aria-label="Servers"
		className="box-border flex max-w-full flex-[1_1_260px] flex-col gap-2.5 border-r border-v2-line px-4 pt-7 pb-10"
	>
		<div className="flex items-center gap-2 px-1 pb-1.5">
			<span className="v2-label">
				Servers · {servers.length + (showLocal ? 1 : 0)}
			</span>
			<span className="flex-1" />
			{canCreate && (
				<HandleServers>
					<button
						type="button"
						aria-label="Add server"
						className="flex size-[30px] items-center justify-center border border-v2-border text-v2-text transition-colors hover:border-white/25 hover:bg-v2-hover"
					>
						<Plus className="size-3.5" strokeWidth={2.2} />
					</button>
				</HandleServers>
			)}
		</div>
		{showLocal && (
			<ServerItem
				name="Dokploy Server"
				kind="Local"
				ip={localIp}
				online
				active={!selectedId}
			/>
		)}
		{servers.map((server) => (
			<ServerItem
				key={server.serverId}
				serverId={server.serverId}
				name={server.name}
				kind={server.serverType}
				ip={server.ipAddress}
				online={server.serverStatus !== "inactive"}
				active={server.serverId === selectedId}
			/>
		))}
	</nav>
);

interface ItemProps {
	serverId?: string;
	name: string;
	kind?: string;
	ip?: string;
	online: boolean;
	active: boolean;
}

const ServerItem = ({
	serverId,
	name,
	kind,
	ip,
	online,
	active,
}: ItemProps) => (
	<Link
		to="/v2/infrastructure"
		search={(prev) => ({ ...prev, serverId })}
		aria-current={active ? "page" : undefined}
		className={cn(
			"flex w-full flex-col gap-2.5 border border-v2-line bg-v2-surface p-3.5 text-v2-text transition-colors hover:bg-[#0f0f0f]",
			active && "border-v2-text bg-[#121212] hover:bg-[#121212]",
		)}
	>
		<span className="flex w-full items-center gap-2">
			<span
				aria-hidden
				className={cn(
					"size-2 flex-none rounded-full",
					online ? "bg-v2-ok" : "bg-v2-err",
				)}
			/>
			<span className="truncate text-sm font-semibold">{name}</span>
			<span className="flex-1" />
			<span className="font-mono-v2 text-[10px] tracking-[.06em] text-v2-muted uppercase">
				{kind}
			</span>
		</span>
		{ip && <span className="font-mono-v2 text-[11px] text-v2-muted">{ip}</span>}
	</Link>
);
