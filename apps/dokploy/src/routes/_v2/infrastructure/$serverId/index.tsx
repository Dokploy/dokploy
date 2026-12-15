import { createFileRoute, redirect } from "@tanstack/react-router";
import { NoSectionAccess } from "~/components/v2/infrastructure/infrastructure";
import {
	loadInfrastructure,
	SECTION_PATHS,
} from "~/components/v2/infrastructure/sections";

export const Route = createFileRoute("/_v2/infrastructure/$serverId/")({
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
