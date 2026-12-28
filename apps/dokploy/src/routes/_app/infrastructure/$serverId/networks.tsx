import { createFileRoute } from "@tanstack/react-router";
import {
	guardSection,
	toServerId,
} from "~/components/dashboard/infrastructure/sections";
import { ServerConnectionGate } from "~/components/dashboard/infrastructure/server-connection-gate";
import { ShowNetworks } from "~/components/dashboard/networks/show-networks";

export const Route = createFileRoute("/_app/infrastructure/$serverId/networks")(
	{
		beforeLoad: ({ context, params }) =>
			guardSection(context.trpc, params.serverId, "networks"),
		component: Page,
	},
);

function Page() {
	const serverId = toServerId(Route.useParams().serverId);
	return (
		<ServerConnectionGate serverId={serverId}>
			<ShowNetworks serverId={serverId} />
		</ServerConnectionGate>
	);
}
