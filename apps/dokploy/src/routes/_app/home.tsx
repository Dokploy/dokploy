import { createFileRoute } from "@tanstack/react-router";
import { DashboardHome } from "~/components/dashboard/projects/dashboard-home";

export const Route = createFileRoute("/_app/home")({
	loader: async ({ context }) => {
		await context.trpc.project.all.prefetch();
	},
	component: DashboardHome,
});
