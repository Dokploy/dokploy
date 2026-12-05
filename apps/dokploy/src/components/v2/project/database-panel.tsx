import { ShowEnvironment } from "~/components/dashboard/application/environment/show-environment";
import { ShowDockerLogs } from "~/components/dashboard/application/logs/show";
import { ShowBackups } from "~/components/dashboard/database/backups/show-backups";
import { ShowDatabaseAdvancedSettings } from "~/components/dashboard/shared/show-database-advanced-settings";
import { TransferService } from "~/components/dashboard/shared/transfer-service";
import { api } from "~/utils/api";
import { DATABASES, useDatabase } from "./databases";
import { canMonitor, ServiceMonitoring } from "./service-monitoring";
import { ServicePanel } from "./service-panel";
import type { CanvasService, DatabaseType, ServiceSection } from "./services";

interface Props {
	service: CanvasService & { type: DatabaseType };
	tab?: string;
	onTab: (tab: string) => void;
	onClose: () => void;
}

export const DatabasePanel = ({ service, tab, onTab, onClose }: Props) => {
	const { id, type } = service;
	const data = useDatabase(type, id);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const appName = data?.appName ?? "";

	const sections: ServiceSection[] = [
		{
			id: "general",
			label: "General",
			group: "Run",
			content: (
				<div className="flex flex-col gap-4">{DATABASES[type].general(id)}</div>
			),
		},
		{
			id: "logs",
			label: "Logs",
			group: "Run",
			compact: true,
			hidden: !permissions?.logs.read,
			content: (
				<ShowDockerLogs
					appName={appName}
					serverId={data?.serverId ?? ""}
					serviceId={id}
				/>
			),
		},
		{
			id: "monitoring",
			label: "Monitoring",
			group: "Run",
			hidden:
				!permissions?.monitoring.read || !data || !canMonitor(data, isCloud),
			content: data && (
				<ServiceMonitoring
					serviceId={id}
					appName={appName}
					serverId={data.serverId}
					server={data.server}
				/>
			),
		},
		{
			id: "environment",
			label: "Environment",
			group: "Configure",
			compact: true,
			hidden: !permissions?.envVars.read,
			content: <ShowEnvironment id={id} type={type} />,
		},
		{
			id: "advanced",
			label: "Advanced",
			group: "Configure",
			hidden: !permissions?.service.create,
			content: <ShowDatabaseAdvancedSettings id={id} type={type} />,
		},
		{
			id: "backups",
			label: "Backups",
			group: "Automate",
			compact: true,
			hidden: type === "redis",
			content: type !== "redis" && (
				<ShowBackups id={id} databaseType={type} backupType="database" />
			),
		},
	];

	return (
		<ServicePanel
			service={service}
			sections={sections}
			tab={tab}
			appName={data?.appName}
			serverId={data?.serverId}
			onTab={onTab}
			onClose={onClose}
			manage={
				permissions?.service.create && (
					<>
						{DATABASES[type].update(id)}
						<TransferService id={id} type={type} serverId={data?.serverId} />
					</>
				)
			}
		/>
	);
};
