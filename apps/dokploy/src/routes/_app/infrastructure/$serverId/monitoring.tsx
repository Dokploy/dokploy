import { createFileRoute } from "@tanstack/react-router";
import {
	guardSection,
	toServerId,
} from "~/components/dashboard/infrastructure/sections";
import { ShowServerMonitoring } from "~/components/dashboard/monitoring/server/show-server-monitoring";
import { ListLoader } from "~/components/shared/list-states";

export const Route = createFileRoute(
	"/_app/infrastructure/$serverId/monitoring",
)({
	beforeLoad: ({ context, params }) =>
		guardSection(context.trpc, params.serverId, "monitoring"),
	pendingComponent: ListLoader,
	component: Page,
});

function Page() {
	const serverId = toServerId(Route.useParams().serverId);
	return <ShowServerMonitoring serverId={serverId} className="pt-0 md:px-0" />;
}
