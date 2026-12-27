import { ShowClusterSettings } from "~/components/dashboard/application/advanced/cluster/show-cluster-settings";
import { ShowResources } from "~/components/dashboard/application/advanced/show-resources";
import { ShowVolumes } from "~/components/dashboard/application/advanced/volumes/show-volumes";
import { ShowEnvironment } from "~/components/dashboard/application/environment/show-environment";
import { ShowDockerLogs } from "~/components/dashboard/application/logs/show";
import { ShowSchedules } from "~/components/dashboard/application/schedules/show-schedules";
import { ShowBackups } from "~/components/dashboard/database/backups/show-backups";
import { AssignNetworks } from "~/components/dashboard/networks/assign-networks";
import { ShowCustomCommand } from "~/components/dashboard/postgres/advanced/show-custom-command";
import { RebuildDatabase } from "~/components/dashboard/shared/rebuild-database";
import { TransferService } from "~/components/dashboard/shared/transfer-service";
import { api } from "~/utils/api";
import { DATABASES } from "./databases";
import { ServiceMonitoring } from "./service-monitoring";
import { ServicePanel } from "./service-panel";
import type { CanvasService } from "./services";

interface Props {
	service: CanvasService;
	type: keyof typeof DATABASES;
}

export const DatabasePanel = ({ service, type }: Props) => {
	const database = DATABASES[type];
	const { data } = database.useOne(service.id);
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
						<database.Update id={service.id} />
						<TransferService
							id={service.id}
							type={type}
							serverId={data?.serverId}
						/>
					</>
				)
			}
			sections={[
				{
					id: "general",
					label: "Connection",
					content: <database.General id={service.id} />,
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
							serviceId={service.id}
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
							serviceId={service.id}
							serverId={data?.serverId}
						/>
					),
				},
				{
					id: "environment",
					label: "Environment",
					hidden: !permissions?.envVars.read,
					content: <ShowEnvironment id={service.id} type={type} />,
				},
				{
					id: "backups",
					label: "Backups",
					hidden: type === "redis" || !permissions?.backup.read,
					content: type !== "redis" && (
						<ShowBackups
							id={service.id}
							databaseType={type}
							backupType="database"
						/>
					),
				},
			]}
			settings={[
				{
					id: "general-settings",
					label: "Image & command",
					items: [
						{
							id: "command",
							label: "Image & command",
							keywords: "docker image version arguments upgrade",
							hidden: !canEdit,
							content: <ShowCustomCommand id={service.id} type={type} />,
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
							content: <ShowResources id={service.id} type={type} />,
						},
						{
							id: "swarm",
							label: "Replicas",
							keywords:
								"replicas health check healthcheck restart policy rollback placement labels",
							hidden: !canEdit || type === "libsql",
							content: type !== "libsql" && (
								<ShowClusterSettings id={service.id} type={type} />
							),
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
							content: <ShowVolumes id={service.id} type={type} />,
						},
					],
				},
				{
					id: "networking",
					label: "Networking",
					items: [
						{
							id: "networks",
							label: "Networks",
							keywords: "docker network overlay dokploy-network",
							hidden: !canEdit,
							content: <AssignNetworks id={service.id} type={type} />,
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
							content: <ShowSchedules id={service.id} scheduleType={type} />,
						},
					],
				},
				{
					id: "danger",
					label: "Danger zone",
					items: [
						{
							id: "rebuild",
							label: "Rebuild database",
							keywords: "delete reset data",
							hidden: !canEdit,
							content: <RebuildDatabase id={service.id} type={type} />,
						},
					],
				},
			]}
		/>
	);
};
