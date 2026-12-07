import { ShowEnvironment } from "~/components/dashboard/application/environment/show-environment";
import { ShowDockerLogs } from "~/components/dashboard/application/logs/show";
import { ShowBackups } from "~/components/dashboard/database/backups/show-backups";
import { ShowDatabaseAdvancedSettings } from "~/components/dashboard/shared/show-database-advanced-settings";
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
			compact={["backups", "logs", "environment", "general"]}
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
					label: "General",
					group: "Run",
					content: <database.General id={service.id} />,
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
							serviceId={service.id}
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
							serviceId={service.id}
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
					content: <ShowEnvironment id={service.id} type={type} />,
				},
				{
					id: "advanced",
					label: "Advanced",
					group: "Configure",
					hidden: !permissions?.service.create,
					content: <ShowDatabaseAdvancedSettings id={service.id} type={type} />,
				},
				{
					id: "backups",
					label: "Backups",
					group: "Automate",
					hidden: type === "redis",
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
