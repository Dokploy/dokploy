import { createFileRoute } from "@tanstack/react-router";
import { ProjectsHome } from "~/components/v2/projects/projects-home";
import { FILTERS, VIEWS } from "~/components/v2/projects/projects-toolbar";

const pick = <T extends string>(options: readonly T[], value: unknown) =>
	options.find((option) => option === value);

export const Route = createFileRoute("/v2/projects")({
	validateSearch: (
		search: Record<string, unknown>,
	): {
		q?: string;
		filter?: (typeof FILTERS)[number];
		view?: (typeof VIEWS)[number];
	} => ({
		q: search.q === undefined ? undefined : String(search.q),
		filter: pick(FILTERS, search.filter),
		view: pick(VIEWS, search.view),
	}),
	loader: async ({ context }) => {
		await context.trpc.project.all.prefetch();
	},
	component: ProjectsHome,
});
