import { ShowTraefikSystem } from "~/components/dashboard/file-system/show-traefik-system";
import { ShowServerMonitoring } from "~/components/dashboard/monitoring/server/show-server-monitoring";
import { ShowNetworks } from "~/components/dashboard/networks/show-networks";
import { ShowRequests } from "~/components/dashboard/requests/show-requests";
import { AddSandbox } from "~/components/dashboard/sandbox/add-sandbox";
import { ShowSandboxes } from "~/components/dashboard/sandbox/show-sandboxes";
import { ServerSecurityTabs } from "~/components/dashboard/settings/servers/security/show-server-security";
import { api } from "~/utils/api";
import { DockerSection } from "./docker-sections";
import type { InfraSection } from "./infrastructure";
import { ServerConnectionGate } from "./server-connection-gate";

interface Props {
	section?: InfraSection;
	serverId?: string;
}

export const SectionContent = ({ section, serverId }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();

	switch (section) {
		case "monitoring":
			return (
				<ShowServerMonitoring serverId={serverId} className="pt-0 md:px-0" />
			);
		case "docker":
			return (
				<ServerConnectionGate serverId={serverId}>
					<DockerSection serverId={serverId} />
				</ServerConnectionGate>
			);
		case "networks":
			return (
				<ServerConnectionGate serverId={serverId}>
					<ShowNetworks serverId={serverId} />
				</ServerConnectionGate>
			);
		case "traefik":
			return (
				<ServerConnectionGate serverId={serverId}>
					<ShowTraefikSystem serverId={serverId} />
				</ServerConnectionGate>
			);
		case "security":
			return serverId ? (
				<ServerConnectionGate serverId={serverId}>
					<ServerSecurityTabs serverId={serverId} />
				</ServerConnectionGate>
			) : null;
		case "requests":
			return <ShowRequests />;
		case "sandboxes":
			return (
				<section className="flex flex-col gap-3">
					<div className="flex items-center justify-between gap-3">
						<p className="text-xs text-v2-muted">
							Ephemeral containers for agents and automations.
						</p>
						{permissions?.sandbox.create && <AddSandbox serverId={serverId} />}
					</div>
					<ServerConnectionGate serverId={serverId}>
						<ShowSandboxes serverId={serverId} />
					</ServerConnectionGate>
				</section>
			);
		default:
			return null;
	}
};
