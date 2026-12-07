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
import { api } from "~/utils/api";
import { ServiceMonitoring } from "./service-monitoring";
import { ServicePanel } from "./service-panel";
import type { CanvasService } from "./services";

export const ComposePanel = ({ service }: { service: CanvasService }) => {
	const composeId = service.id;
	const { data } = api.compose.one.useQuery(
		{ composeId },
		{ refetchInterval: 5000 },
	);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const serverId = data?.serverId ?? "";
	const appName = data?.appName ?? "";
	const composeType = data?.composeType ?? "docker-compose";

	return (
		<ServicePanel
			service={{ ...service, status: data?.composeStatus ?? service.status }}
			appName={data?.appName}
			description={data?.description}
			compact={["deployments", "logs", "environment", "domains"]}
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
					id: "general",
					label: "General",
					group: "Run",
					content: <ShowGeneralCompose composeId={composeId} />,
				},
				{
					id: "deployments",
					label: "Deployments",
					group: "Run",
					hidden: !permissions?.deployment.read,
					content: (
						<ShowDeployments
							id={composeId}
							type="compose"
							serverId={serverId}
							refreshToken={data?.refreshToken || ""}
						/>
					),
				},
				{
					id: "containers",
					label: "Containers",
					group: "Run",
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
					label: "Logs",
					group: "Run",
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
					group: "Run",
					hidden:
						!permissions?.monitoring.read || (!!data?.serverId && !isCloud),
					content: (
						<ServiceMonitoring
							appName={appName}
							serviceId={composeId}
							serverId={data?.serverId}
							server={data?.server}
							composeType={composeType}
						/>
					),
				},
				{
					id: "environment",
					label: "Environment",
					group: "Configure",
					hidden: !permissions?.envVars.read,
					content: <ShowEnvironment id={composeId} type="compose" />,
				},
				{
					id: "domains",
					label: "Domains",
					group: "Configure",
					hidden: !permissions?.domain.read,
					content: <ShowDomains id={composeId} type="compose" />,
				},
				{
					id: "advanced",
					label: "Advanced",
					group: "Configure",
					hidden: !permissions?.service.create,
					content: (
						<>
							<AddCommandCompose composeId={composeId} />
							<ShowVolumes id={composeId} type="compose" />
							<ShowImport composeId={composeId} />
							<AssignComposeNetworks composeId={composeId} />
							<IsolatedDeploymentTab composeId={composeId} />
							<FreshVolumes composeId={composeId} />
						</>
					),
				},
				{
					id: "backups",
					label: "Backups",
					group: "Automate",
					hidden: !permissions?.service.create,
					content: <ShowBackups id={composeId} backupType="compose" />,
				},
				{
					id: "schedules",
					label: "Schedules",
					group: "Automate",
					hidden: !permissions?.schedule.read,
					content: <ShowSchedules id={composeId} scheduleType="compose" />,
				},
				{
					id: "volume-backups",
					label: "Volume Backups",
					group: "Automate",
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
					id: "patches",
					label: "Patches",
					group: "Automate",
					hidden: data?.sourceType === "raw",
					content: <ShowPatches id={composeId} type="compose" />,
				},
			]}
		/>
	);
};
