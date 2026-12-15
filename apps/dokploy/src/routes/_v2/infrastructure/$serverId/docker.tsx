import { createFileRoute } from "@tanstack/react-router";
import { DockerSection } from "~/components/v2/infrastructure/docker-sections";
import {
	guardSection,
	toServerId,
} from "~/components/v2/infrastructure/sections";
import { ServerConnectionGate } from "~/components/v2/infrastructure/server-connection-gate";

export const Route = createFileRoute("/_v2/infrastructure/$serverId/docker")({
	beforeLoad: ({ context, params }) =>
		guardSection(context.trpc, params.serverId, "docker"),
	component: Page,
});

function Page() {
	const serverId = toServerId(Route.useParams().serverId);
	return (
		<ServerConnectionGate serverId={serverId}>
			<DockerSection serverId={serverId} />
		</ServerConnectionGate>
	);
}
