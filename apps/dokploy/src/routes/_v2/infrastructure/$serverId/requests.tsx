import { createFileRoute } from "@tanstack/react-router";
import { ShowRequests } from "~/components/dashboard/requests/show-requests";
import { guardSection } from "~/components/v2/infrastructure/sections";

export const Route = createFileRoute("/_v2/infrastructure/$serverId/requests")({
	beforeLoad: ({ context, params }) =>
		guardSection(context.trpc, params.serverId, "requests"),
	component: ShowRequests,
});
