import { ComposeFreeMonitoring } from "~/components/dashboard/monitoring/free/container/show-free-compose-monitoring";
import { ContainerFreeMonitoring } from "~/components/dashboard/monitoring/free/container/show-free-container-monitoring";
import { ComposePaidMonitoring } from "~/components/dashboard/monitoring/paid/container/show-paid-compose-monitoring";
import { ContainerPaidMonitoring } from "~/components/dashboard/monitoring/paid/container/show-paid-container-monitoring";
import { api } from "~/utils/api";

interface Props {
	serviceId: string;
	appName: string;
	serverId: string | null;
	server?: {
		ipAddress: string;
		metricsConfig: { server: { port: number; token: string } } | null;
	} | null;
	composeType?: "stack" | "docker-compose";
}

export const canMonitor = (
	service: { serverId: string | null },
	isCloud?: boolean,
) => !service.serverId || !!isCloud;

export const ServiceMonitoring = ({
	serviceId,
	appName,
	serverId,
	server,
	composeType,
}: Props) => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const metrics = server?.metricsConfig?.server;

	// Remote servers only expose metrics through the paid monitoring agent, which Cloud provides.
	if (serverId && isCloud) {
		const baseUrl = `http://${server?.ipAddress}:${metrics?.port}`;
		return composeType ? (
			<ComposePaidMonitoring
				serverId={serverId}
				baseUrl={baseUrl}
				token={metrics?.token ?? ""}
				appName={appName}
				appType={composeType}
			/>
		) : (
			<ContainerPaidMonitoring
				appName={appName}
				baseUrl={baseUrl}
				token={metrics?.token ?? ""}
			/>
		);
	}

	return composeType ? (
		<ComposeFreeMonitoring
			serverId={serverId ?? ""}
			appName={appName}
			appType={composeType}
			serviceId={serviceId}
		/>
	) : (
		<ContainerFreeMonitoring appName={appName} serviceId={serviceId} />
	);
};
