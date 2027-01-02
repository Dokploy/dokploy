import { createFileRoute } from "@tanstack/react-router";
import {
	guardSection,
	toServerId,
} from "~/components/dashboard/infrastructure/sections";
import { ServerConnectionGate } from "~/components/dashboard/infrastructure/server-connection-gate";
import { ServerSecurityTabs } from "~/components/dashboard/settings/servers/security/show-server-security";
import { ListLoader } from "~/components/shared/list-states";

export const Route = createFileRoute("/_app/infrastructure/$serverId/security")(
	{
		beforeLoad: ({ context, params }) =>
			guardSection(context.trpc, params.serverId, "security"),
		pendingComponent: ListLoader,
		component: Page,
	},
);

function Page() {
	const serverId = toServerId(Route.useParams().serverId);
	return serverId ? (
		<ServerConnectionGate serverId={serverId}>
			<ServerSecurityTabs serverId={serverId} />
		</ServerConnectionGate>
	) : null;
}
