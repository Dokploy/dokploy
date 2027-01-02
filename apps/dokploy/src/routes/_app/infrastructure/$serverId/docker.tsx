import { createFileRoute } from "@tanstack/react-router";
import { DockerSection } from "~/components/dashboard/infrastructure/docker-sections";
import {
	guardSection,
	toServerId,
} from "~/components/dashboard/infrastructure/sections";
import { ServerConnectionGate } from "~/components/dashboard/infrastructure/server-connection-gate";
import { ListLoader } from "~/components/shared/list-states";

export const Route = createFileRoute("/_app/infrastructure/$serverId/docker")({
	beforeLoad: ({ context, params }) =>
		guardSection(context.trpc, params.serverId, "docker"),
	pendingComponent: ListLoader,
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
