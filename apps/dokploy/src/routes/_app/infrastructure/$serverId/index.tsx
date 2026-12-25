import { createFileRoute, redirect } from "@tanstack/react-router";
import { NoSectionAccess } from "~/components/dashboard/infrastructure/infrastructure";
import {
	loadInfrastructure,
	SECTION_PATHS,
} from "~/components/dashboard/infrastructure/sections";

export const Route = createFileRoute("/_app/infrastructure/$serverId/")({
	beforeLoad: async ({ context, params }) => {
		const { sections } = await loadInfrastructure(
			context.trpc,
			params.serverId,
		);
		const first = sections[0];
		if (first) {
			throw redirect({
				to: SECTION_PATHS[first],
				params: { serverId: params.serverId },
				replace: true,
			});
		}
	},
	component: NoSectionAccess,
});
