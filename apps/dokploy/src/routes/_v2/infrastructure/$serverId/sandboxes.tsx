import { createFileRoute } from "@tanstack/react-router";
import { SandboxesSection } from "~/components/dashboard/sandbox/show-sandboxes";
import {
	guardSection,
	toServerId,
} from "~/components/v2/infrastructure/sections";

export const Route = createFileRoute("/_v2/infrastructure/$serverId/sandboxes")(
	{
		beforeLoad: ({ context, params }) =>
			guardSection(context.trpc, params.serverId, "sandboxes"),
		component: Page,
	},
);

function Page() {
	const serverId = toServerId(Route.useParams().serverId);
	return <SandboxesSection serverId={serverId} />;
}
