import { ShowSchedules } from "~/components/dashboard/application/schedules/show-schedules";
import { ShowTraefikSystem } from "~/components/dashboard/file-system/show-traefik-system";
import { ShowServerMonitoring } from "~/components/dashboard/monitoring/server/show-server-monitoring";
import { ShowNetworks } from "~/components/dashboard/networks/show-networks";
import { ShowRequests } from "~/components/dashboard/requests/show-requests";
import { SandboxesSection } from "~/components/dashboard/sandbox/show-sandboxes";
import { ServerSecurityTabs } from "~/components/dashboard/settings/servers/security/show-server-security";
import { DockerSection } from "./docker-sections";
import type { InfraSection } from "./infrastructure";
import { ServerConnectionGate } from "./server-connection-gate";

interface Props {
	section?: InfraSection;
	serverId?: string;
}

export const SectionContent = ({ section, serverId }: Props) => {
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
		case "schedules":
			return (
				<ShowSchedules
					scheduleType={serverId ? "server" : "dokploy-server"}
					id={serverId ?? "dokploy-server"}
				/>
			);
		case "requests":
			return <ShowRequests />;
		case "sandboxes":
			return <SandboxesSection serverId={serverId} />;
		default:
			return null;
	}
};
