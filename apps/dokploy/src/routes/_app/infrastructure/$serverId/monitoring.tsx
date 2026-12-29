import { createFileRoute } from "@tanstack/react-router";
import {
	guardSection,
	toServerId,
} from "~/components/dashboard/infrastructure/sections";
import { ShowServerMonitoring } from "~/components/dashboard/monitoring/server/show-server-monitoring";

export const Route = createFileRoute(
	"/_app/infrastructure/$serverId/monitoring",
)({
	beforeLoad: ({ context, params }) =>
		guardSection(context.trpc, params.serverId, "monitoring"),
	component: Page,
});

function Page() {
	const serverId = toServerId(Route.useParams().serverId);
	return <ShowServerMonitoring serverId={serverId} className="pt-0 md:px-0" />;
}
