import { ShowDokployActions } from "~/components/dashboard/settings/servers/actions/show-dokploy-actions";
import { ShowStorageActions } from "~/components/dashboard/settings/servers/actions/show-storage-actions";
import { ShowTraefikActions } from "~/components/dashboard/settings/servers/actions/show-traefik-actions";
import { TerminalModal } from "~/components/dashboard/settings/web-server/terminal-modal";
import { Button } from "~/components/ui/button";
import type { RouterOutputs } from "~/utils/api";
import { api } from "~/utils/api";
import { RemoteServerActions } from "./remote-server-actions";

interface Props {
	name: string;
	spec: string;
	server?: RouterOutputs["server"]["all"][number];
	isLocal: boolean;
}

export const ServerHeader = ({ name, spec, server, isLocal }: Props) => {
	const { data: user } = api.user.get.useQuery();
	const isAdmin = user?.role === "owner" || user?.role === "admin";

	return (
		<div className="flex flex-wrap items-center gap-x-4 gap-y-3">
			<div className="flex flex-[1_1_320px] flex-col gap-1.5">
				<span className="v2-label">Infrastructure / {name}</span>
				<h1 className="m-0 text-[34px] leading-[1.05] font-medium tracking-[-0.04em]">
					{name}
				</h1>
				<span className="font-mono-v2 text-xs text-v2-muted">{spec}</span>
			</div>
			{server && <RemoteServerActions server={server} />}
			{isLocal && isAdmin && (
				<div className="flex flex-wrap gap-2">
					<TerminalModal serverId="local" asButton>
						<Button variant="outline" className="h-[38px] px-3 text-[13px]">
							Open Terminal
						</Button>
					</TerminalModal>
					<ShowDokployActions />
					<ShowTraefikActions />
					<ShowStorageActions />
				</div>
			)}
		</div>
	);
};
