import { createFileRoute } from "@tanstack/react-router";
import { InfrastructurePage } from "~/components/dashboard/infrastructure/infrastructure";
import {
	LOCAL_SERVER,
	loadInfrastructure,
} from "~/components/dashboard/infrastructure/sections";

export const Route = createFileRoute("/_app/infrastructure")({
	loader: async ({ context }) => {
		await loadInfrastructure(context.trpc, LOCAL_SERVER);
	},
	component: InfrastructurePage,
});
