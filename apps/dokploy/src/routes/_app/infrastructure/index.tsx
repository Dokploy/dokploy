import { createFileRoute, redirect } from "@tanstack/react-router";
import { NoServers } from "~/components/dashboard/infrastructure/infrastructure";
import {
	LOCAL_SERVER,
	loadInfrastructure,
} from "~/components/dashboard/infrastructure/sections";

export const Route = createFileRoute("/_app/infrastructure/")({
	beforeLoad: async ({ context }) => {
		const { isCloud, servers } = await loadInfrastructure(
			context.trpc,
			LOCAL_SERVER,
		);
		// Cloud has no local Dokploy server, so it opens the first remote one.
		const serverId = isCloud ? servers[0]?.serverId : LOCAL_SERVER;
		if (serverId) {
			throw redirect({
				to: "/infrastructure/$serverId",
				params: { serverId },
				replace: true,
			});
		}
	},
	component: NoServers,
});
