import { Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { HandleServers } from "~/components/dashboard/settings/servers/handle-servers";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import {
	type InfraSection,
	type InfraServer,
	LOCAL_SERVER,
	SECTION_PATHS,
} from "./sections";

interface Props {
	servers: InfraServer[];
	selectedId?: string;
	section?: InfraSection;
}

export const ServerList = ({ servers, selectedId, section }: Props) => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: webServer } = api.settings.getWebServerSettings.useQuery(
		undefined,
		{ enabled: isCloud === false },
	);

	const items = [
		...(isCloud
			? []
			: [
					{
						serverId: undefined,
						name: "Dokploy Server",
						ipAddress: webServer?.serverIp ?? "",
						role: "Local",
					},
				]),
		...servers.map((server) => ({
			...server,
			role: server.serverType === "build" ? "Build" : "Remote",
		})),
	];

	return (
		<nav
			aria-label="Servers"
			className="flex max-w-full flex-[1_1_260px] flex-col gap-2.5 border-r border-v2-line px-4 pt-7 pb-10 max-[900px]:border-r-0 max-[900px]:border-b"
		>
			<div className="flex items-center gap-2 px-1 pb-1.5">
				<span className="v2-label">Servers · {items.length}</span>
				<span className="flex-1" />
				{permissions?.server.create && (
					<HandleServers>
						<button
							type="button"
							aria-label="Add server"
							className="flex size-[30px] items-center justify-center border border-v2-border transition-colors hover:border-v2-sep hover:bg-v2-hover rounded-md"
						>
							<PlusIcon className="size-3.5" />
						</button>
					</HandleServers>
				)}
			</div>
			{items.map((item) => {
				const selected = item.serverId === selectedId;
				return (
					<Link
						key={item.serverId ?? LOCAL_SERVER}
						// A section the target server lacks redirects to its first one.
						to={section ? SECTION_PATHS[section] : "/infrastructure/$serverId"}
						params={{ serverId: item.serverId ?? LOCAL_SERVER }}
						aria-current={selected ? "page" : undefined}
						className={cn(
							"flex w-full flex-col gap-2.5 border border-v2-line bg-v2-surface p-3.5 transition-colors hover:bg-v2-row rounded-lg",
							selected && "border-v2-text bg-v2-hover hover:bg-v2-hover",
						)}
					>
						<span className="flex w-full items-center gap-2">
							<ConnectionDot serverId={item.serverId} />
							<span className="truncate text-sm font-semibold">
								{item.name}
							</span>
							<span className="flex-1" />
							<span className="font-mono-v2 text-[10px] uppercase tracking-[0.06em] text-v2-muted">
								{item.role}
							</span>
						</span>
						{item.ipAddress && (
							<span className="font-mono-v2 text-[11px] text-v2-muted">
								{item.ipAddress}
							</span>
						)}
					</Link>
				);
			})}
		</nav>
	);
};

const ConnectionDot = ({ serverId }: { serverId?: string }) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canCheck = !!serverId && !!permissions?.server.read;
	const { isSuccess, isError } = api.server.checkConnection.useQuery(
		{ serverId: serverId ?? "" },
		{
			enabled: canCheck,
			retry: false,
			staleTime: 60_000,
			refetchOnWindowFocus: false,
		},
	);
	const ok = !serverId || isSuccess;
	const label = ok
		? "Reachable"
		: isError
			? "Unreachable"
			: canCheck
				? "Checking"
				: "Status unavailable";
	return (
		<span
			role="img"
			aria-label={label}
			title={label}
			className={cn(
				"size-2 flex-none rounded-full",
				ok ? "bg-v2-ok" : isError ? "bg-v2-err" : "bg-v2-faint",
			)}
		/>
	);
};
