import { createFileRoute } from "@tanstack/react-router";
import { guardSection } from "~/components/dashboard/infrastructure/sections";
import { ShowRequests } from "~/components/dashboard/requests/show-requests";
import { ListLoader } from "~/components/shared/list-states";

export const Route = createFileRoute("/_app/infrastructure/$serverId/requests")(
	{
		beforeLoad: ({ context, params }) =>
			guardSection(context.trpc, params.serverId, "requests"),
		pendingComponent: ListLoader,
		component: ShowRequests,
	},
);
