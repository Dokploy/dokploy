import { ComposeMonitoring } from "~/components/dashboard/monitoring/container/show-compose-monitoring";
import { ContainerMonitoring } from "~/components/dashboard/monitoring/container/show-container-monitoring";
import { ListLoader } from "~/components/shared/list-states";

interface Props {
	appName: string;
	serviceId: string;
	serverId?: string | null;
	composeType?: "docker-compose" | "stack";
}

export const ServiceMonitoring = ({
	appName,
	serviceId,
	serverId,
	composeType,
}: Props) => {
	if (!appName) return <ListLoader rows={4} />;
	return composeType ? (
		<ComposeMonitoring
			appName={appName}
			appType={composeType}
			serviceId={serviceId}
			serverId={serverId || undefined}
		/>
	) : (
		<ContainerMonitoring
			appName={appName}
			serviceId={serviceId}
			serverId={serverId || undefined}
		/>
	);
};
