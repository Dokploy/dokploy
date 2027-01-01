import { ShowServers } from "~/components/dashboard/settings/logs-and-metrics/show-servers";
import { ShowTelemetryProviders } from "~/components/dashboard/settings/logs-and-metrics/show-telemetry-providers";

export function LogsAndMetricsSection() {
	return (
		<div className="flex flex-col gap-4">
			<ShowTelemetryProviders />
			<ShowServers />
		</div>
	);
}
