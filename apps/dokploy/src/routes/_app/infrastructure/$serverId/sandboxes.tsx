import { createFileRoute } from "@tanstack/react-router";
import {
	guardSection,
	toServerId,
} from "~/components/dashboard/infrastructure/sections";
import { SandboxesSection } from "~/components/dashboard/sandbox/show-sandboxes";

export const Route = createFileRoute(
	"/_app/infrastructure/$serverId/sandboxes",
)({
	beforeLoad: ({ context, params }) =>
		guardSection(context.trpc, params.serverId, "sandboxes"),
	component: Page,
});

function Page() {
	const serverId = toServerId(Route.useParams().serverId);
	return <SandboxesSection serverId={serverId} />;
}
