import { createFileRoute, redirect } from "@tanstack/react-router";
import { InfrastructureLayout } from "~/components/v2/infrastructure/infrastructure";
import { loadInfrastructure } from "~/components/v2/infrastructure/sections";

export const Route = createFileRoute("/_v2/infrastructure/$serverId")({
	beforeLoad: async ({ context, params }) => {
		const { found } = await loadInfrastructure(context.trpc, params.serverId);
		if (!found) {
			throw redirect({ to: "/infrastructure", replace: true });
		}
	},
	component: Page,
});

function Page() {
	const { serverId } = Route.useParams();
	return <InfrastructureLayout serverParam={serverId} />;
}
