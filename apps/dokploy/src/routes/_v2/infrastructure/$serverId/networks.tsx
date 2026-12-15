import { createFileRoute } from "@tanstack/react-router";
import { ShowNetworks } from "~/components/dashboard/networks/show-networks";
import {
	guardSection,
	toServerId,
} from "~/components/v2/infrastructure/sections";
import { ServerConnectionGate } from "~/components/v2/infrastructure/server-connection-gate";

export const Route = createFileRoute("/_v2/infrastructure/$serverId/networks")({
	beforeLoad: ({ context, params }) =>
		guardSection(context.trpc, params.serverId, "networks"),
	component: Page,
});

function Page() {
	const serverId = toServerId(Route.useParams().serverId);
	return (
		<ServerConnectionGate serverId={serverId}>
			<ShowNetworks serverId={serverId} />
		</ServerConnectionGate>
	);
}
