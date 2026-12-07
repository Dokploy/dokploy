import { createFileRoute, redirect } from "@tanstack/react-router";
import { ProjectPage } from "~/components/v2/project/project-page";

export const Route = createFileRoute("/v2/project/$projectId")({
	validateSearch: (
		search: Record<string, unknown>,
	): { environmentId?: string; service?: string; tab?: string } => ({
		environmentId:
			typeof search.environmentId === "string"
				? search.environmentId
				: undefined,
		service: typeof search.service === "string" ? search.service : undefined,
		tab: typeof search.tab === "string" ? search.tab : undefined,
	}),
	loader: async ({ context, params }) => {
		const project = await context.trpc.project.one
			.fetch({ projectId: params.projectId })
			.catch(() => null);
		if (!project) {
			throw redirect({ to: "/v2/projects" });
		}
		await Promise.allSettled([
			context.trpc.environment.byProjectId.ensureData({
				projectId: params.projectId,
			}),
			context.trpc.settings.isCloud.ensureData(),
		]);
	},
	component: ProjectPage,
});
