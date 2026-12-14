import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowServerMonitoring } from "~/components/dashboard/monitoring/server/show-server-monitoring";
import { ServerFilter } from "~/components/shared/server-filter";
import { Card } from "~/components/ui/card";

export const Route = createFileRoute("/dashboard/monitoring")({
	validateSearch: (search: Record<string, unknown>): { serverId?: string } => ({
		serverId: typeof search.serverId === "string" ? search.serverId : undefined,
	}),
	beforeLoad: async ({ context }) => {
		const permissions = await context.trpc.user.getPermissions
			.fetch()
			.catch(() => null);
		if (!permissions?.monitoring.read) {
			throw redirect({ to: "/dashboard/home" });
		}
	},
	component: MonitoringPage,
});

function MonitoringPage() {
	return (
		<ServerFilter>
			{(serverId) => (
				<Card className="bg-sidebar p-1.5 sm:p-2.5 rounded-xl w-full">
					<div className="rounded-xl bg-background shadow-md p-4">
						<ShowServerMonitoring serverId={serverId} />
					</div>
				</Card>
			)}
		</ServerFilter>
	);
}
