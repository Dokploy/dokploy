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
		<div className="max-w-full flex-[1_1_260px] border-r border-border max-[900px]:border-r-0 max-[900px]:border-b">
			<nav
				aria-label="Servers"
				className="flex flex-col gap-2.5 px-4 pt-7 pb-10 min-[901px]:sticky min-[901px]:top-[57px] min-[901px]:max-h-[calc(100vh-57px-var(--banner-height,0px))] min-[901px]:overflow-y-auto [scrollbar-width:thin] [scrollbar-color:#262626_transparent]"
			>
				<div className="flex items-center gap-2 px-1 pb-1.5">
					<span className="app-label">Servers · {items.length}</span>
					<span className="flex-1" />
					{permissions?.server.create && (
						<HandleServers>
							<button
								type="button"
								aria-label="Add server"
								className="flex size-[30px] items-center justify-center border border-input transition-colors hover:border-muted-foreground/40 hover:bg-accent rounded-md"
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
							className={cn(
								"flex w-full flex-col gap-2.5 border border-border bg-card p-3.5 transition-colors hover:bg-muted rounded-lg",
								selected && "border-foreground bg-accent hover:bg-accent",
							)}
						>
							<span className="flex w-full items-center gap-2">
								<ConnectionDot serverId={item.serverId} />
								<span className="truncate text-sm font-semibold">
									{item.name}
								</span>
								<span className="flex-1" />
								<span className="font-sans text-[10px] uppercase tracking-[0.06em] text-muted-foreground">
									{item.role}
								</span>
							</span>
							{item.ipAddress && (
								<span className="font-sans text-[11px] text-muted-foreground">
									{item.ipAddress}
								</span>
							)}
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
