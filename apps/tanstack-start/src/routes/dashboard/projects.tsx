import { createFileRoute } from "@tanstack/react-router";
import { ShowProjects } from "@/components/dashboard/projects/show";

export const Route = createFileRoute("/dashboard/projects")({
	loader: async ({ context }) => {
		await Promise.all([
			context.trpc.settings.isCloud.prefetch(),
			context.trpc.user.get.prefetch(),
		]);
	},
	component: Dashboard,
});

function Dashboard() {
	return <ShowProjects />;
}
