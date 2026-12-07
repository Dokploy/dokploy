import { ShowClusterSettings } from "~/components/dashboard/application/advanced/cluster/show-cluster-settings";
import { ShowHighAvailability } from "~/components/dashboard/application/advanced/cluster/show-high-availability";
import { AddCommand } from "~/components/dashboard/application/advanced/general/add-command";
import { ShowPorts } from "~/components/dashboard/application/advanced/ports/show-port";
import { ShowRedirects } from "~/components/dashboard/application/advanced/redirects/show-redirects";
import { ShowSecurity } from "~/components/dashboard/application/advanced/security/show-security";
import { ShowBuildServer } from "~/components/dashboard/application/advanced/show-build-server";
import { ShowResources } from "~/components/dashboard/application/advanced/show-resources";
import { ShowTraefikConfig } from "~/components/dashboard/application/advanced/traefik/show-traefik-config";
import { ShowVolumes } from "~/components/dashboard/application/advanced/volumes/show-volumes";
import { ShowDeployments } from "~/components/dashboard/application/deployments/show-deployments";
import { ShowDomains } from "~/components/dashboard/application/domains/show-domains";
import { ShowEnvironment } from "~/components/dashboard/application/environment/show";
import { ShowGeneralApplication } from "~/components/dashboard/application/general/show";
import { ShowDockerLogs } from "~/components/dashboard/application/logs/show";
import { ShowPatches } from "~/components/dashboard/application/patches/show-patches";
import { ShowPreviewDeployments } from "~/components/dashboard/application/preview-deployments/show-preview-deployments";
import { ShowSchedules } from "~/components/dashboard/application/schedules/show-schedules";
import { UpdateApplication } from "~/components/dashboard/application/update-application";
import { ShowVolumeBackups } from "~/components/dashboard/application/volume-backups/show-volume-backups";
import { AssignNetworks } from "~/components/dashboard/networks/assign-networks";
import { TransferService } from "~/components/dashboard/shared/transfer-service";
import { api } from "~/utils/api";
import { ServiceMonitoring } from "./service-monitoring";
import { ServicePanel } from "./service-panel";
import type { CanvasService } from "./services";

export const ApplicationPanel = ({ service }: { service: CanvasService }) => {
	const applicationId = service.id;
	const { data } = api.application.one.useQuery(
		{ applicationId },
		{ refetchInterval: 5000 },
	);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const serverId = data?.serverId ?? "";

	return (
		<ServicePanel
			service={{
				...service,
				status: data?.applicationStatus ?? service.status,
			}}
			appName={data?.appName}
			description={data?.description}
			compact={["deployments", "logs", "environment", "domains"]}
			menu={
				permissions?.service.create && (
					<>
						<UpdateApplication applicationId={applicationId} />
						<TransferService
							id={applicationId}
							type="application"
							serverId={data?.serverId}
						/>
					</>
				)
			}
			sections={[
				{
					id: "general",
					label: "General",
					group: "Run",
					content: <ShowGeneralApplication applicationId={applicationId} />,
				},
				{
					id: "deployments",
					label: "Deployments",
					group: "Run",
					hidden: !permissions?.deployment.read,
					content: (
						<ShowDeployments
							id={applicationId}
							type="application"
							serverId={serverId}
							refreshToken={data?.refreshToken || ""}
						/>
					),
				},
				{
					id: "preview-deployments",
					label: "Preview Deployments",
					group: "Run",
					hidden: !permissions?.deployment.read,
					content: <ShowPreviewDeployments applicationId={applicationId} />,
				},
				{
					id: "logs",
					label: "Logs",
					group: "Run",
					hidden: !permissions?.logs.read,
					content: (
						<ShowDockerLogs
							appName={data?.appName || ""}
							serverId={serverId}
							serviceId={applicationId}
						/>
					),
				},
				{
					id: "monitoring",
					label: "Monitoring",
					group: "Run",
					hidden:
						!permissions?.monitoring.read || (!!data?.serverId && !isCloud),
					content: (
						<ServiceMonitoring
							appName={data?.appName || ""}
							serviceId={applicationId}
							serverId={data?.serverId}
							server={data?.server}
						/>
					),
				},
				{
					id: "environment",
					label: "Environment",
					group: "Configure",
					hidden: !permissions?.envVars.read,
					content: <ShowEnvironment applicationId={applicationId} />,
				},
				{
					id: "domains",
					label: "Domains",
					group: "Configure",
					hidden: !permissions?.domain.read,
					content: <ShowDomains id={applicationId} type="application" />,
				},
				{
					id: "advanced",
					label: "Advanced",
					group: "Configure",
					hidden: !permissions?.service.create,
					content: (
						<>
							<AddCommand applicationId={applicationId} />
							<ShowHighAvailability applicationId={applicationId} />
							<ShowClusterSettings id={applicationId} type="application" />
							<ShowBuildServer applicationId={applicationId} />
							<ShowResources id={applicationId} type="application" />
							<ShowVolumes id={applicationId} type="application" />
							<AssignNetworks id={applicationId} type="application" />
							<ShowRedirects applicationId={applicationId} />
							<ShowSecurity applicationId={applicationId} />
							<ShowPorts applicationId={applicationId} />
							<ShowTraefikConfig applicationId={applicationId} />
						</>
					),
				},
				{
					id: "schedules",
					label: "Schedules",
					group: "Automate",
					hidden: !permissions?.schedule.read,
					content: (
						<ShowSchedules id={applicationId} scheduleType="application" />
					),
				},
				{
					id: "volume-backups",
					label: "Volume Backups",
					group: "Automate",
					hidden: !permissions?.volumeBackup.read,
					content: (
						<ShowVolumeBackups
							id={applicationId}
							type="application"
							serverId={serverId}
						/>
					),
				},
				{
					id: "patches",
					label: "Patches",
					group: "Automate",
					hidden: data?.sourceType === "docker",
					content: <ShowPatches id={applicationId} type="application" />,
				},
			]}
		/>
	);
};
