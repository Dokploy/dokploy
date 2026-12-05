import { ShowTraefikSystem } from "~/components/dashboard/file-system/show-traefik-system";
import { ContainerFreeMonitoring } from "~/components/dashboard/monitoring/free/container/show-free-container-monitoring";
import { ShowNetworks } from "~/components/dashboard/networks/show-networks";
import { ShowRequests } from "~/components/dashboard/requests/show-requests";
import { AddSandbox } from "~/components/dashboard/sandbox/add-sandbox";
import { ShowSandboxes } from "~/components/dashboard/sandbox/show-sandboxes";
import type { RouterOutputs } from "~/utils/api";
import { api } from "~/utils/api";
import { ContainersSection, SwarmSection } from "./docker-sections";
import { LocalOverview, RemoteOverview } from "./overview";

export const SECTIONS = [
	{ id: "overview", label: "Overview" },
	{ id: "monitoring", label: "Monitoring" },
	{ id: "containers", label: "Containers" },
	{ id: "swarm", label: "Swarm" },
	{ id: "networks", label: "Networks" },
	{ id: "traefik", label: "Traefik" },
	{ id: "requests", label: "Requests" },
	{ id: "sandboxes", label: "Sandboxes" },
] as const;

export type SectionId = (typeof SECTIONS)[number]["id"];

interface Props {
	section: SectionId;
	serverId?: string;
	server?: RouterOutputs["server"]["all"][number];
}

export const SectionContent = ({ section, serverId, server }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();

	switch (section) {
		case "overview":
			if (!serverId) return <LocalOverview />;
			return server ? <RemoteOverview server={server} /> : null;
		case "monitoring":
			return (
				<div className="border border-v2-line-2 bg-v2-surface p-4 sm:p-6">
					<ContainerFreeMonitoring appName="dokploy" />
				</div>
			);
		case "containers":
			return <ContainersSection serverId={serverId} />;
		case "swarm":
			return <SwarmSection serverId={serverId} />;
		case "networks":
			return <ShowNetworks serverId={serverId} />;
		case "traefik":
			return <ShowTraefikSystem serverId={serverId} />;
		case "requests":
			return <ShowRequests />;
		case "sandboxes":
			return (
				<section className="flex flex-col gap-3">
					<div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
						<h2 className="m-0 text-base font-semibold">Sandboxes</h2>
						<span className="text-[13px] text-v2-muted">
							Ephemeral containers for agents and automations
						</span>
						<span className="flex-1" />
						{permissions?.sandbox.create && <AddSandbox serverId={serverId} />}
					</div>
					<ShowSandboxes serverId={serverId} />
				</section>
			);
	}
};
