import { createFileRoute } from "@tanstack/react-router";
import { ShowTraefikSystem } from "~/components/dashboard/file-system/show-traefik-system";
import {
	guardSection,
	toServerId,
} from "~/components/dashboard/infrastructure/sections";
import { ServerConnectionGate } from "~/components/dashboard/infrastructure/server-connection-gate";
import { ListLoader } from "~/components/shared/list-states";

export const Route = createFileRoute("/_app/infrastructure/$serverId/traefik")({
	beforeLoad: ({ context, params }) =>
		guardSection(context.trpc, params.serverId, "traefik"),
	pendingComponent: ListLoader,
	component: Page,
});

function Page() {
	const serverId = toServerId(Route.useParams().serverId);
	return (
		<ServerConnectionGate serverId={serverId}>
			<ShowTraefikSystem serverId={serverId} />
		</ServerConnectionGate>
	);
}
