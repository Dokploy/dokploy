import { createFileRoute, redirect } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { ContainerFreeMonitoring } from "~/components/dashboard/monitoring/free/container/show-free-container-monitoring";
import { ShowPaidMonitoring } from "~/components/dashboard/monitoring/paid/servers/show-paid-monitoring";
import { ShowResourceUsage } from "~/components/dashboard/monitoring/resource-usage/show-resource-usage";
import { ServerFilter } from "~/components/shared/server-filter";
import { Card } from "~/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { api } from "~/utils/api";

const BASE_URL = "http://localhost:3001/metrics";

const DEFAULT_TOKEN = "metrics";

export const Route = createFileRoute("/dashboard/monitoring")({
	beforeLoad: async ({ context }) => {
		if (await context.trpc.settings.isCloud.fetch()) {
			throw redirect({ to: "/dashboard/home" });
		}
		const permissions = await context.trpc.user.getPermissions
			.fetch()
			.catch(() => null);
		if (!permissions?.monitoring.read || !permissions.docker.read) {
			throw redirect({ to: "/dashboard/home" });
		}
	},
	component: Dashboard,
});

function Dashboard() {
	const [toggleMonitoring, _setToggleMonitoring] = useLocalStorage(
		"monitoring-enabled",
		false,
	);

	const { data: monitoring, isPending } = api.user.getMetricsToken.useQuery();
	return (
		<div className="space-y-4 pb-10">
			{isPending ? (
				<Card className="bg-sidebar  p-1.5 sm:p-2.5 rounded-xl  mx-auto  items-center">
					<div className="rounded-xl bg-background flex shadow-md px-4 w-full min-h-[50vh] justify-center items-center text-muted-foreground">
						Loading... <Loader2 className="h-4 w-4 animate-spin" />
					</div>
				</Card>
			) : (
				<Tabs defaultValue="overview" className="space-y-4">
					<TabsList>
						<TabsTrigger value="overview">Overview</TabsTrigger>
						<TabsTrigger value="resource-usage">Resource Usage</TabsTrigger>
					</TabsList>
					<TabsContent value="overview">
						{toggleMonitoring ? (
							<Card className="bg-sidebar  p-1.5 sm:p-2.5 rounded-xl  mx-auto">
								<div className="rounded-xl bg-background shadow-md">
									<ShowPaidMonitoring
										BASE_URL={
											process.env.NODE_ENV === "production"
												? `http://${monitoring?.serverIp}:${monitoring?.metricsConfig?.server?.port}/metrics`
												: BASE_URL
										}
										token={
											process.env.NODE_ENV === "production"
												? monitoring?.metricsConfig?.server?.token
												: DEFAULT_TOKEN
										}
									/>
								</div>
							</Card>
						) : (
							<Card className="h-full bg-sidebar  p-1.5 sm:p-2.5 rounded-xl">
								<div className="rounded-xl bg-background shadow-md p-4 sm:p-6">
									<ContainerFreeMonitoring appName="dokploy" />
								</div>
							</Card>
						)}
					</TabsContent>
					<TabsContent value="resource-usage">
						<ServerFilter>
							{(serverId) => <ShowResourceUsage serverId={serverId} />}
						</ServerFilter>
					</TabsContent>
				</Tabs>
			)}
		</div>
	);
}
