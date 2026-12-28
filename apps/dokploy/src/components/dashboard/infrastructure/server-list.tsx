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
		<div className="flex-none border-border max-[1180px]:border-b min-[1181px]:w-56 min-[1181px]:border-r">
			<nav
				aria-label="Servers"
				className="flex flex-col gap-0.5 px-2 py-3 min-[1181px]:sticky min-[1181px]:top-14 min-[1181px]:max-h-[calc(100vh-56px)] min-[1181px]:group-has-data-banner/app:max-h-[calc(100vh-73px-var(--banner-height,0px))] min-[1181px]:overflow-y-auto [scrollbar-width:thin] [scrollbar-color:#262626_transparent]"
			>
				<div className="flex items-center gap-2 pb-1.5 pl-2">
					<span className="app-label">Servers · {items.length}</span>
					<span className="flex-1" />
					{permissions?.server.create && (
						<HandleServers>
							<button
								type="button"
								aria-label="Add server"
								className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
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
							to={
								section ? SECTION_PATHS[section] : "/infrastructure/$serverId"
							}
							params={{ serverId: item.serverId ?? LOCAL_SERVER }}
							aria-current={selected ? "page" : undefined}
							title={item.ipAddress || undefined}
							className={cn(
								"flex h-8 w-full items-center gap-2 rounded-md px-2 text-[14px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
								selected && "bg-accent font-medium text-foreground",
							)}
						>
							<ConnectionDot serverId={item.serverId} />
							<span className="min-w-0 flex-1 truncate">{item.name}</span>
							<span className="text-[11px] font-normal text-muted-foreground">
								{item.role}
							</span>
						</Link>
					);
				})}
			</nav>
		</div>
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
				ok
					? "bg-green-600 dark:bg-green-500"
					: isError
						? "bg-destructive"
						: "bg-muted-foreground/70",
			)}
		/>
	);
};
