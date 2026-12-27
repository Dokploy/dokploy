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
	const canEdit = !!permissions?.service.create;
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
			]}
			settings={[
				{
					id: "general",
					label: "Source & build",
					items: [
						{
							id: "source",
							label: "Source",
							keywords:
								"git repository github gitlab branch docker image upload autodeploy clean cache watch paths submodules",
							content: <ShowGeneralApplication applicationId={applicationId} />,
						},
						{
							id: "build",
							label: "Build type",
							keywords:
								"dockerfile nixpacks railpack buildpacks static builder publish directory",
							hidden: !canEdit || data?.sourceType === "docker",
							content: <ShowBuildChooseForm applicationId={applicationId} />,
						},
						{
							id: "command",
							label: "Start command",
							keywords: "entrypoint arguments args run",
							hidden: !canEdit,
							content: <AddCommand applicationId={applicationId} />,
						},
						{
							id: "build-server",
							label: "Build server",
							keywords: "registry remote",
							hidden: !canEdit,
							content: <ShowBuildServer applicationId={applicationId} />,
						},
						{
							id: "patches",
							label: "Patches",
							keywords: "override files",
							hidden: !data || data.sourceType === "docker",
							content: <ShowPatches id={applicationId} type="application" />,
						},
					],
				},
				{
					id: "domains",
					label: "Domains",
					items: [
						{
							id: "domain-list",
							label: "Domains",
							keywords: "host url https ssl certificate letsencrypt path",
							hidden: !permissions?.domain.read,
							content: <ShowDomains id={applicationId} type="application" />,
						},
						{
							id: "redirects",
							label: "Redirects",
							keywords: "www regex rewrite",
							hidden: !canEdit,
							content: <ShowRedirects applicationId={applicationId} />,
						},
						{
							id: "security",
							label: "Password protection",
							keywords: "basic auth security username login",
							hidden: !canEdit,
							content: <ShowSecurity applicationId={applicationId} />,
						},
					],
				},
				{
					id: "networking",
					label: "Networking",
					items: [
						{
							id: "ports",
							label: "Ports",
							keywords: "expose publish tcp udp",
							hidden: !canEdit,
							content: <ShowPorts applicationId={applicationId} />,
						},
						{
							id: "networks",
							label: "Networks",
							keywords: "docker network overlay dokploy-network",
							hidden: !canEdit,
							content: <AssignNetworks id={applicationId} type="application" />,
						},
						{
							id: "traefik",
							label: "Traefik",
							keywords: "proxy middleware configuration file",
							hidden: !canEdit,
							content: <ShowTraefikConfig applicationId={applicationId} />,
						},
					],
				},
				{
					id: "advanced",
					label: "Resources & scaling",
					items: [
						{
							id: "resources",
							label: "Resources",
							keywords: "memory ram cpu limit reservation shm ulimits",
							hidden: !canEdit,
							content: <ShowResources id={applicationId} type="application" />,
						},
						{
							id: "swarm",
							label: "Replicas",
							keywords:
								"replicas cluster registry health check healthcheck restart policy rollback placement labels update config log driver",
							hidden: !canEdit,
							content: (
								<ShowClusterSettings id={applicationId} type="application" />
							),
						},
						{
							id: "high-availability",
							label: "High availability",
							keywords: "replicas nodes workers rolling",
							hidden: !canEdit,
							content: <ShowHighAvailability applicationId={applicationId} />,
						},
					],
				},
				{
					id: "storage",
					label: "Storage",
					items: [
						{
							id: "volumes",
							label: "Volumes",
							keywords: "mount bind file persistent disk",
							hidden: !canEdit,
							content: <ShowVolumes id={applicationId} type="application" />,
						},
						{
							id: "volume-backups",
							label: "Volume backups",
							keywords: "s3 restore",
							hidden: !permissions?.volumeBackup.read,
							content: (
								<ShowVolumeBackups
									id={applicationId}
									type="application"
									serverId={serverId}
								/>
							),
						},
					],
				},
				{
					id: "schedules",
					label: "Scheduled tasks",
					items: [
						{
							id: "schedule-list",
							label: "Scheduled tasks",
							keywords: "cron job schedules",
							hidden: !permissions?.schedule.read,
							content: (
								<ShowSchedules id={applicationId} scheduleType="application" />
							),
						},
					],
				},
				{
					id: "preview-deployments",
					label: "Previews",
					items: [
						{
							id: "preview-list",
							label: "Preview deployments",
							keywords: "pull request pr wildcard",
							hidden: !permissions?.deployment.read,
							content: <ShowPreviewDeployments applicationId={applicationId} />,
						},
					],
				},
			]}
		/>
	);
};
