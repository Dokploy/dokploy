import { createFileRoute } from "@tanstack/react-router";
import { ShowServerMonitoring } from "~/components/dashboard/monitoring/server/show-server-monitoring";
import {
	guardSection,
	toServerId,
} from "~/components/v2/infrastructure/sections";

export const Route = createFileRoute(
	"/_v2/infrastructure/$serverId/monitoring",
)({
	beforeLoad: ({ context, params }) =>
		guardSection(context.trpc, params.serverId, "monitoring"),
	component: Page,
});

function Page() {
	const serverId = toServerId(Route.useParams().serverId);
	return <ShowServerMonitoring serverId={serverId} className="pt-0 md:px-0" />;
}
