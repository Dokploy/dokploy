import { createFileRoute } from "@tanstack/react-router";
import { guardSection } from "~/components/dashboard/infrastructure/sections";
import { ShowRequests } from "~/components/dashboard/requests/show-requests";

export const Route = createFileRoute("/_app/infrastructure/$serverId/requests")(
	{
		beforeLoad: ({ context, params }) =>
			guardSection(context.trpc, params.serverId, "requests"),
		component: ShowRequests,
	},
);
