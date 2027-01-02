import { createFileRoute } from "@tanstack/react-router";
import { InfrastructurePage } from "~/components/dashboard/infrastructure/infrastructure";
import {
	LOCAL_SERVER,
	loadInfrastructure,
} from "~/components/dashboard/infrastructure/sections";
import { InfrastructureSkeleton } from "~/components/layouts/page-skeletons";

export const Route = createFileRoute("/_app/infrastructure")({
	loader: async ({ context }) => {
		await loadInfrastructure(context.trpc, LOCAL_SERVER);
	},
	pendingComponent: InfrastructureSkeleton,
	component: InfrastructurePage,
});
