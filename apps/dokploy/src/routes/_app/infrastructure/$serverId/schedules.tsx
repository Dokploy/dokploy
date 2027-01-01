import { createFileRoute } from "@tanstack/react-router";
import { ShowSchedules } from "~/components/dashboard/application/schedules/show-schedules";
import {
	guardSection,
	toServerId,
} from "~/components/dashboard/infrastructure/sections";
import { ListLoader } from "~/components/shared/list-states";

export const Route = createFileRoute(
	"/_app/infrastructure/$serverId/schedules",
)({
	beforeLoad: ({ context, params }) =>
		guardSection(context.trpc, params.serverId, "schedules"),
	pendingComponent: ListLoader,
	component: Page,
});

function Page() {
	const serverId = toServerId(Route.useParams().serverId);
	return (
		<ShowSchedules
			scheduleType={serverId ? "server" : "dokploy-server"}
			id={serverId ?? "dokploy-server"}
		/>
	);
}
