import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowSchedules } from "~/components/dashboard/application/schedules/show-schedules";
import { ServerFilter } from "~/components/shared/server-filter";
import { Card } from "~/components/ui/card";

export const Route = createFileRoute("/dashboard/schedules")({
	validateSearch: (search: Record<string, unknown>): { serverId?: string } => ({
		serverId: typeof search.serverId === "string" ? search.serverId : undefined,
	}),
	beforeLoad: async ({ context }) => {
		const member = await context.trpc.user.get.fetch().catch(() => null);
		if (!member || (member.role !== "owner" && member.role !== "admin")) {
			throw redirect({ to: "/" });
		}
	},
	component: SchedulesPage,
});

function SchedulesPage() {
	return (
		<ServerFilter>
			{(serverId) => (
				<div className="w-full">
					<Card className="h-full bg-sidebar p-1.5 sm:p-2.5 rounded-xl w-full min-h-[45vh]">
						<ShowSchedules
							scheduleType={serverId ? "server" : "dokploy-server"}
							id={serverId ?? "dokploy-server"}
						/>
					</Card>
				</div>
			)}
		</ServerFilter>
	);
}
