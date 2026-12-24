import { useSearch } from "@tanstack/react-router";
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
import { ShowBuildChooseForm } from "~/components/dashboard/application/build/show";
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
	const { deployment } = useSearch({ from: "/_app/project/$projectId" });
	const { data } = api.application.one.useQuery(
		{ applicationId },
		{ refetchInterval: 5000 },
	);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const serverId = data?.serverId ?? "";

	return (
		<ServicePanel
			service={{
				...service,
				status: data?.applicationStatus ?? service.status,
			}}
			appName={data?.appName}
			serverId={data?.serverId}
			description={data?.description}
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
					id: "deployments",
					label: "Deployments",
					hidden: !permissions?.deployment.read,
					content: (
						<ShowDeployments
							id={applicationId}
							type="application"
							serverId={serverId}
							refreshToken={data?.refreshToken || ""}
							initialOpenId={deployment}
						/>
					),
				},
				{
					id: "logs",
					fill: true,
					label: "Logs",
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
					hidden: !permissions?.monitoring.read,
					content: (
						<ServiceMonitoring
							appName={data?.appName || ""}
							serviceId={applicationId}
							serverId={data?.serverId}
						/>
					),
				},
				{
					id: "environment",
					label: "Environment",
					hidden: !permissions?.envVars.read,
					content: <ShowEnvironment applicationId={applicationId} />,
				},
				{
					id: "general",
					label: "Source",
					settings: true,
					content: <ShowGeneralApplication applicationId={applicationId} />,
				},
				{
					id: "build",
					label: "Build",
					settings: true,
					hidden: !permissions?.service.create,
					content: (
						<>
							<ShowBuildChooseForm applicationId={applicationId} />
							<ShowBuildServer applicationId={applicationId} />
						</>
					),
				},
				{
					id: "domains",
					label: "Networking",
					settings: true,
					hidden: !permissions?.domain.read && !permissions?.service.create,
					content: (
						<>
							{permissions?.domain.read && (
								<ShowDomains id={applicationId} type="application" />
							)}
							{permissions?.service.create && (
								<>
									<ShowPorts applicationId={applicationId} />
									<ShowRedirects applicationId={applicationId} />
									<ShowSecurity applicationId={applicationId} />
									<AssignNetworks id={applicationId} type="application" />
									<ShowTraefikConfig applicationId={applicationId} />
								</>
							)}
						</>
					),
				},
				{
					id: "advanced",
					label: "Deploy",
					settings: true,
					hidden: !permissions?.service.create,
					content: (
						<>
							<AddCommand applicationId={applicationId} />
							<ShowResources id={applicationId} type="application" />
							<ShowHighAvailability applicationId={applicationId} />
							<ShowClusterSettings id={applicationId} type="application" />
						</>
					),
				},
				{
					id: "volumes",
					label: "Volumes",
					settings: true,
					hidden: !permissions?.service.create,
					content: <ShowVolumes id={applicationId} type="application" />,
				},
				{
					id: "preview-deployments",
					label: "Preview deployments",
					settings: true,
					hidden: !permissions?.deployment.read,
					content: <ShowPreviewDeployments applicationId={applicationId} />,
				},
				{
					id: "schedules",
					label: "Schedules",
					settings: true,
					hidden: !permissions?.schedule.read,
					content: (
						<ShowSchedules id={applicationId} scheduleType="application" />
					),
				},
				{
					id: "volume-backups",
					label: "Volume backups",
					settings: true,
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
					settings: true,
					hidden: !data || data.sourceType === "docker",
					content: <ShowPatches id={applicationId} type="application" />,
				},
			]}
		/>
	);
};
