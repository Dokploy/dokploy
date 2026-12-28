import { useSearch } from "@tanstack/react-router";
import { ShowImport } from "~/components/dashboard/application/advanced/import/show-import";
import { ShowVolumes } from "~/components/dashboard/application/advanced/volumes/show-volumes";
import { ShowDeployments } from "~/components/dashboard/application/deployments/show-deployments";
import { ShowDomains } from "~/components/dashboard/application/domains/show-domains";
import { ShowEnvironment } from "~/components/dashboard/application/environment/show-environment";
import { ShowPatches } from "~/components/dashboard/application/patches/show-patches";
import { ShowSchedules } from "~/components/dashboard/application/schedules/show-schedules";
import { ShowVolumeBackups } from "~/components/dashboard/application/volume-backups/show-volume-backups";
import { AddCommandCompose } from "~/components/dashboard/compose/advanced/add-command";
import { IsolatedDeploymentTab } from "~/components/dashboard/compose/advanced/add-isolation";
import { FreshVolumes } from "~/components/dashboard/compose/advanced/fresh-volumes";
import { ShowComposeContainers } from "~/components/dashboard/compose/containers/show-compose-containers";
import { ShowGeneralCompose } from "~/components/dashboard/compose/general/show";
import { ShowDockerLogsCompose } from "~/components/dashboard/compose/logs/show";
import { ShowDockerLogsStack } from "~/components/dashboard/compose/logs/show-stack";
import { UpdateCompose } from "~/components/dashboard/compose/update-compose";
import { ShowBackups } from "~/components/dashboard/database/backups/show-backups";
import { AssignComposeNetworks } from "~/components/dashboard/networks/assign-compose-networks";
import { TransferService } from "~/components/dashboard/shared/transfer-service";
import { ComposeResourceLimits } from "~/components/proprietary/resource-limits/compose-resource-limits";
import { useResourceProfile } from "~/components/proprietary/resource-limits/resource-profile-notice";
import { api } from "~/utils/api";
import { ServiceMonitoring } from "./service-monitoring";
import { ServicePanel } from "./service-panel";
import type { CanvasService } from "./services";

export const ComposePanel = ({ service }: { service: CanvasService }) => {
	const composeId = service.id;
	const { deployment } = useSearch({ from: "/_app/project/$projectId" });
	const { data } = api.compose.one.useQuery(
		{ composeId },
		{ refetchInterval: 5000 },
	);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canEdit = !!permissions?.service.create;
	const { data: limits } = useResourceProfile(composeId, "compose");
	const serverId = data?.serverId ?? "";
	const appName = data?.appName ?? "";
	const composeType = data?.composeType ?? "docker-compose";

	return (
		<ServicePanel
			service={{ ...service, status: data?.composeStatus ?? service.status }}
			appName={data?.appName}
			serverId={data?.serverId}
			composeType={data?.composeType}
			description={data?.description}
			menu={
				permissions?.service.create && (
					<>
						<UpdateCompose composeId={composeId} />
						<TransferService
							id={composeId}
							type="compose"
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
							id={composeId}
							type="compose"
							serverId={serverId}
							refreshToken={data?.refreshToken || ""}
							initialOpenId={deployment}
						/>
					),
				},
				{
					id: "containers",
					label: "Containers",
					hidden: !permissions?.service.read,
					content: (
						<ShowComposeContainers
							serverId={data?.serverId || undefined}
							appName={appName}
							appType={composeType}
							serviceId={composeId}
						/>
					),
				},
				{
					id: "logs",
					fill: true,
					label: "Logs",
					hidden: !permissions?.logs.read,
					content:
						composeType === "docker-compose" ? (
							<ShowDockerLogsCompose
								serverId={serverId}
								appName={appName}
								appType={composeType}
								serviceId={composeId}
							/>
						) : (
							<ShowDockerLogsStack
								serverId={serverId}
								appName={appName}
								serviceId={composeId}
							/>
						),
				},
				{
					id: "monitoring",
					label: "Monitoring",
					hidden: !permissions?.monitoring.read,
					content: (
						<ServiceMonitoring
							appName={appName}
							serviceId={composeId}
							serverId={data?.serverId}
							composeType={composeType}
						/>
					),
				},
				{
					id: "environment",
					label: "Environment",
					hidden: !permissions?.envVars.read,
					content: <ShowEnvironment id={composeId} type="compose" />,
				},
			]}
			settings={[
				{
					id: "general",
					label: "Compose file",
					items: [
						{
							id: "source",
							label: "Compose file",
							keywords:
								"yaml git repository github branch raw source autodeploy watch paths",
							content: <ShowGeneralCompose composeId={composeId} />,
						},
						{
							id: "command",
							label: "Deploy command",
							keywords: "pull images docker compose up",
							hidden: !canEdit,
							content: <AddCommandCompose composeId={composeId} />,
						},
						{
							id: "patches",
							label: "Patches",
							keywords: "override files",
							hidden: !data || data.sourceType === "raw",
							content: <ShowPatches id={composeId} type="compose" />,
						},
						{
							id: "import",
							label: "Import",
							keywords: "template base64",
							hidden: !canEdit,
							content: <ShowImport composeId={composeId} />,
						},
					],
				},
				{
					id: "domains",
					label: "Domains & networks",
					items: [
						{
							id: "domain-list",
							label: "Domains",
							keywords: "host url https ssl certificate letsencrypt",
							hidden: !permissions?.domain.read,
							content: <ShowDomains id={composeId} type="compose" />,
						},
						{
							id: "networks",
							label: "Networks",
							keywords: "docker network overlay dokploy-network",
							hidden: !canEdit,
							content: <AssignComposeNetworks composeId={composeId} />,
						},
						{
							id: "isolation",
							label: "Isolated deployment",
							keywords: "network",
							hidden: !canEdit || !data?.isolatedDeployment,
							content: <IsolatedDeploymentTab composeId={composeId} />,
						},
					],
				},
				{
					id: "storage",
					label: "Storage & backups",
					items: [
						{
							id: "volumes",
							label: "Volumes",
							keywords: "mount bind file persistent disk",
							hidden: !canEdit,
							content: <ShowVolumes id={composeId} type="compose" />,
						},
						{
							id: "backups",
							label: "Database backups",
							keywords: "s3 restore",
							hidden: !permissions?.backup.read,
							content: <ShowBackups id={composeId} backupType="compose" />,
						},
						{
							id: "volume-backups",
							label: "Volume backups",
							keywords: "s3 restore",
							hidden: !permissions?.volumeBackup.read,
							content: (
								<ShowVolumeBackups
									id={composeId}
									type="compose"
									serverId={serverId}
								/>
							),
						},
						{
							id: "danger",
							label: "Fresh volumes",
							keywords: "danger delete reset data",
							hidden: data?.composeType !== "docker-compose",
							content: <FreshVolumes composeId={composeId} />,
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
							content: <ShowSchedules id={composeId} scheduleType="compose" />,
						},
					],
				},
				{
					id: "limits",
					label: "Resource limits",
					items: [
						{
							id: "resources",
							label: "Resource limits",
							keywords: "memory ram cpu",
							hidden:
								!canEdit ||
								(!limits?.profileName && !limits?.resourceLimitsOverride),
							content: <ComposeResourceLimits composeId={composeId} />,
						},
					],
				},
			]}
		/>
	);
};
