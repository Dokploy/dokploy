import { ComposeFreeMonitoring } from "~/components/dashboard/monitoring/free/container/show-free-compose-monitoring";
import { ContainerFreeMonitoring } from "~/components/dashboard/monitoring/free/container/show-free-container-monitoring";
import { ComposePaidMonitoring } from "~/components/dashboard/monitoring/paid/container/show-paid-compose-monitoring";
import { ContainerPaidMonitoring } from "~/components/dashboard/monitoring/paid/container/show-paid-container-monitoring";

interface Props {
	appName: string;
	serviceId: string;
	serverId?: string | null;
	server?: {
		ipAddress: string;
		metricsConfig: { server: { port: number; token: string } };
	} | null;
	composeType?: "docker-compose" | "stack";
}

export const ServiceMonitoring = ({
	appName,
	serviceId,
	serverId,
	server,
	composeType,
}: Props) => {
	if (serverId && server) {
		const baseUrl = `http://${server.ipAddress}:${server.metricsConfig?.server?.port}`;
		const token = server.metricsConfig?.server?.token ?? "";
		return composeType ? (
			<ComposePaidMonitoring
				serverId={serverId}
				appName={appName}
				appType={composeType}
				baseUrl={baseUrl}
				token={token}
			/>
		) : (
			<ContainerPaidMonitoring
				appName={appName}
				baseUrl={baseUrl}
				token={token}
			/>
		);
	}
	return composeType ? (
		<ComposeFreeMonitoring
			appName={appName}
			appType={composeType}
			serviceId={serviceId}
		/>
	) : (
		<ContainerFreeMonitoring appName={appName} serviceId={serviceId} />
	);
};
