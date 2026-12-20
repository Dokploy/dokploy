import { createFileRoute } from "@tanstack/react-router";
import { ProjectsHome } from "~/components/dashboard/projects/projects-home";

export const Route = createFileRoute("/_app/projects")({
	validateSearch: (search: Record<string, unknown>): { q?: string } => ({
		q: search.q ? String(search.q) : undefined,
	}),
	loader: async ({ context }) => {
		await context.trpc.project.all.prefetch();
	},
	component: ProjectsHome,
});
