import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/dashboard/swarm")({
	validateSearch: (search: Record<string, unknown>): { serverId?: string } => ({
		serverId: typeof search.serverId === "string" ? search.serverId : undefined,
	}),
	beforeLoad: ({ search }) => {
		throw redirect({
			to: "/dashboard/docker",
			search: search.serverId
				? { tab: "swarm", serverId: search.serverId }
				: { tab: "swarm" },
		});
	},
});
