import { createFileRoute } from "@tanstack/react-router";
import {
	guardSection,
	toServerId,
} from "~/components/dashboard/infrastructure/sections";
import { SandboxesSection } from "~/components/dashboard/sandbox/show-sandboxes";
import { ListLoader } from "~/components/shared/list-states";

export const Route = createFileRoute(
	"/_app/infrastructure/$serverId/sandboxes",
)({
	beforeLoad: ({ context, params }) =>
		guardSection(context.trpc, params.serverId, "sandboxes"),
	pendingComponent: ListLoader,
	component: Page,
});

function Page() {
	const serverId = toServerId(Route.useParams().serverId);
	return <SandboxesSection serverId={serverId} />;
}
