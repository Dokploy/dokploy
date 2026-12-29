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
					id: "advanced",
					settings: true,
					label: "Deploy",
					hidden: !permissions?.service.create,
					content: (
						<>
							<ShowCustomCommand id={service.id} type={type} />
							{type !== "libsql" && (
								<ShowClusterSettings id={service.id} type={type} />
							)}
							<ShowResources id={service.id} type={type} />
						</>
					),
				},
				{
					id: "volumes",
					settings: true,
					label: "Volumes",
					hidden: !permissions?.service.create,
					content: <ShowVolumes id={service.id} type={type} />,
				},
				{
					id: "networking",
					settings: true,
					label: "Networking",
					hidden: !permissions?.service.create,
					content: <AssignNetworks id={service.id} type={type} />,
				},
				{
					id: "schedules",
					label: "Schedules",
					settings: true,
					hidden: !permissions?.schedule.read,
					content: <ShowSchedules id={service.id} scheduleType={type} />,
				},
				{
					id: "danger",
					settings: true,
					label: "Danger zone",
					hidden: !permissions?.service.create,
					content: <RebuildDatabase id={service.id} type={type} />,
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
		/>
	);
};
