import { X } from "lucide-react";
import { ShowDokployActions } from "~/components/dashboard/settings/servers/actions/show-dokploy-actions";
import { ShowStorageActions } from "~/components/dashboard/settings/servers/actions/show-storage-actions";
import { ShowTraefikActions } from "~/components/dashboard/settings/servers/actions/show-traefik-actions";
import { Button } from "~/components/ui/button";
import { DialogClose, DialogTitle } from "~/components/ui/dialog";
import { api } from "~/utils/api";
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

	const spec = serverId
		? server &&
			[
				`${server.username}@${server.ipAddress}:${server.port}`,
				server.serverType === "build" ? "Build server" : "Deploy server",
			]
				.filter(Boolean)
				.join(" · ")
		: [webServer?.serverIp, version && `Dokploy ${version}`]
				.filter(Boolean)
				.join(" · ");

	return (
		<div className="flex flex-wrap items-center gap-x-2 gap-y-3 sm:flex-nowrap">
			<div className="flex min-w-0 flex-1 flex-col gap-1.5">
				<DialogTitle className="text-xl leading-7 font-semibold tracking-[-0.01em]">
					{name}
				</DialogTitle>
				{spec && (
					<span className="font-sans text-xs text-muted-foreground">
						{spec}
					</span>
				)}
			</div>
			<div className="flex flex-none flex-wrap gap-2 empty:hidden max-sm:order-1 max-sm:w-full max-sm:*:data-[size=default]:flex-1 max-[359px]:gap-1.5 max-[359px]:*:data-[size=default]:px-1.5">
				{server && <RemoteServerActions server={server} />}
				{!serverId && !isCloud && permissions?.organization.update && (
					<>
						<ShowDokployActions />
						<ShowTraefikActions />
						<ShowStorageActions />
					</>
				)}
			</div>
			<DialogClose asChild>
				<Button variant="outline" size="icon" aria-label="Close">
					<X className="size-4" />
				</Button>
			</DialogClose>
		</div>
	);
};
