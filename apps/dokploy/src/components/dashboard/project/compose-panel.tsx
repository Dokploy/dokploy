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
import { api } from "~/utils/api";
import { ServiceMonitoring } from "./service-monitoring";
import { ServicePanel } from "./service-panel";
import type { CanvasService } from "./services";
import { useDeployment } from "./use-deployment";

export const ComposePanel = ({ service }: { service: CanvasService }) => {
	const composeId = service.id;
	const { deployment, setDeployment } = useDeployment();
	const { data } = api.compose.one.useQuery(
		{ composeId },
		{ refetchInterval: 5000 },
	);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const serverId = data?.serverId ?? "";
	const appName = data?.appName ?? "";
	const composeType = data?.composeType ?? "docker-compose";

	return (
		<ServicePanel
			service={service}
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
							openId={deployment}
							onOpenIdChange={setDeployment}
							isDeploying={service.status === "running"}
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
				{
					id: "general",
					label: "Source",
					settings: true,
					content: <ShowGeneralCompose composeId={composeId} />,
				},
				{
					id: "domains",
					label: "Networking",
					settings: true,
					hidden: !permissions?.domain.read && !permissions?.service.create,
					content: (
						<>
							{permissions?.domain.read && (
								<ShowDomains id={composeId} type="compose" />
							)}
							{permissions?.service.create && (
								<AssignComposeNetworks composeId={composeId} />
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
							<AddCommandCompose composeId={composeId} />
							<IsolatedDeploymentTab composeId={composeId} />
							<ComposeResourceLimits composeId={composeId} />
							<ShowImport composeId={composeId} />
						</>
					),
				},
				{
					id: "volumes",
					label: "Volumes",
					settings: true,
					hidden: !permissions?.service.create,
					content: <ShowVolumes id={composeId} type="compose" />,
				},
				{
					id: "backups",
					settings: true,
					label: "Backups",
					hidden: !permissions?.backup.read,
					content: <ShowBackups id={composeId} backupType="compose" />,
				},
				{
					id: "schedules",
					settings: true,
					label: "Schedules",
					hidden: !permissions?.schedule.read,
					content: <ShowSchedules id={composeId} scheduleType="compose" />,
				},
				{
					id: "volume-backups",
					settings: true,
					label: "Volume backups",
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
					settings: true,
					label: "Patches",
					hidden: !data || data.sourceType === "raw",
					content: <ShowPatches id={composeId} type="compose" />,
				},
				{
					id: "danger",
					settings: true,
					label: "Danger zone",
					hidden: data?.composeType !== "docker-compose",
					content: <FreshVolumes composeId={composeId} />,
				},
			]}
		/>
	);
};
