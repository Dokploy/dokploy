import { ComposeMonitoring } from "~/components/dashboard/monitoring/container/show-compose-monitoring";
import { ContainerMonitoring } from "~/components/dashboard/monitoring/container/show-container-monitoring";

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
}: Props) =>
	composeType ? (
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
