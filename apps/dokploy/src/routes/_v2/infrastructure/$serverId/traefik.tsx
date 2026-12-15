import { createFileRoute } from "@tanstack/react-router";
import { ShowTraefikSystem } from "~/components/dashboard/file-system/show-traefik-system";
import {
	guardSection,
	toServerId,
} from "~/components/v2/infrastructure/sections";
import { ServerConnectionGate } from "~/components/v2/infrastructure/server-connection-gate";

export const Route = createFileRoute("/_v2/infrastructure/$serverId/traefik")({
	beforeLoad: ({ context, params }) =>
		guardSection(context.trpc, params.serverId, "traefik"),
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
