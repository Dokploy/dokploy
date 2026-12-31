import { createFileRoute } from "@tanstack/react-router";
import { DashboardHome } from "~/components/dashboard/projects/dashboard-home";
import { HomeSkeleton } from "~/components/layouts/page-skeletons";

export const Route = createFileRoute("/_app/home")({
	loader: async ({ context }) => {
		await context.trpc.project.all.prefetch();
	},
	pendingComponent: HomeSkeleton,
	component: DashboardHome,
});
