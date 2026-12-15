import { createFileRoute } from "@tanstack/react-router";
import { ServerSecurityTabs } from "~/components/dashboard/settings/servers/security/show-server-security";
import {
	guardSection,
	toServerId,
} from "~/components/v2/infrastructure/sections";
import { ServerConnectionGate } from "~/components/v2/infrastructure/server-connection-gate";

export const Route = createFileRoute("/_v2/infrastructure/$serverId/security")({
	beforeLoad: ({ context, params }) =>
		guardSection(context.trpc, params.serverId, "security"),
	component: Page,
});

function Page() {
	const serverId = toServerId(Route.useParams().serverId);
	return serverId ? (
		<ServerConnectionGate serverId={serverId}>
			<ServerSecurityTabs serverId={serverId} />
		</ServerConnectionGate>
	) : null;
}
