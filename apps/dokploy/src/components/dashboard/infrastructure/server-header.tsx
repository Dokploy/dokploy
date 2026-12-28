import { ShowDokployActions } from "~/components/dashboard/settings/servers/actions/show-dokploy-actions";
import { ShowStorageActions } from "~/components/dashboard/settings/servers/actions/show-storage-actions";
import { ShowTraefikActions } from "~/components/dashboard/settings/servers/actions/show-traefik-actions";
import { api } from "~/utils/api";
import { CopyIpButton } from "./copy-ip-button";
import { RemoteServerActions } from "./remote-server-actions";

interface Props {
	serverId?: string;
	name?: string;
}

export const ServerHeader = ({ serverId, name = "Dokploy Server" }: Props) => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: webServer } = api.settings.getWebServerSettings.useQuery(
		undefined,
		{ enabled: !serverId && isCloud === false },
	);
	const { data: version } = api.settings.getDokployVersion.useQuery(undefined, {
		enabled: !serverId,
	});
	const { data: server } = api.server.one.useQuery(
		{ serverId: serverId ?? "" },
		{ enabled: !!serverId && !!permissions?.server.read },
	);

	const ip = serverId ? server?.ipAddress : webServer?.serverIp;
	const detail = serverId
		? server &&
			(server.serverType === "build" ? "Build server" : "Deploy server")
		: version && `Dokploy ${version}`;

	return (
		<div className="flex flex-wrap items-center gap-x-4 gap-y-3">
			<div className="flex flex-[1_1_320px] flex-col gap-1.5">
				<span className="app-label">Infrastructure / {name}</span>
				<h1 className="text-[34px] font-medium leading-[1.05] tracking-[-0.04em]">
					{name}
				</h1>
				{(ip || detail) && (
					<span className="font-sans text-xs text-muted-foreground">
						{server && `${server.username}@`}
						{ip && <CopyIpButton key={ip} ip={ip} />}
						{server && `:${server.port}`}
						{ip && detail && " · "}
						{detail}
					</span>
				)}
			</div>
			<div className="flex flex-wrap gap-2">
				{server && <RemoteServerActions server={server} />}
				{!serverId && !isCloud && permissions?.organization.update && (
					<>
						<ShowDokployActions />
						<ShowTraefikActions />
						<ShowStorageActions />
					</>
				)}
			</div>
		</div>
	);
};
