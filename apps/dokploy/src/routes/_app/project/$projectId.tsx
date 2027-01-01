import { createFileRoute, redirect } from "@tanstack/react-router";
import { ProjectPage } from "~/components/dashboard/project/project-page";
import { ProjectSkeleton } from "~/components/layouts/page-skeletons";
import { readProjectView } from "~/lib/project-view";

export const Route = createFileRoute("/_app/project/$projectId")({
	validateSearch: (
		search: Record<string, unknown>,
	): {
		environmentId?: string;
		service?: string;
		tab?: string;
		deployment?: string;
		backup?: string;
	} => ({
		environmentId:
			typeof search.environmentId === "string"
				? search.environmentId
				: undefined,
		service: typeof search.service === "string" ? search.service : undefined,
		tab: typeof search.tab === "string" ? search.tab : undefined,
		deployment:
			typeof search.deployment === "string" ? search.deployment : undefined,
		backup: typeof search.backup === "string" ? search.backup : undefined,
	}),
	loaderDeps: ({ search }) => ({ environmentId: search.environmentId }),
	loader: async ({ context, params, deps }) => {
		const [environments] = await Promise.all([
			context.trpc.environment.byProjectId
				.ensureData({ projectId: params.projectId })
				.catch(() => []),
			context.trpc.settings.isCloud.ensureData().catch(() => null),
		]);
		if (environments.length === 0) {
			throw redirect({ to: "/projects" });
		}
		const environmentId =
			environments.find((e) => e.environmentId === deps.environmentId)
				?.environmentId ??
			(environments.find((e) => e.isDefault) ?? environments[0])?.environmentId;
		if (environmentId) {
			await Promise.all([
				context.trpc.environment.one
					.ensureData({ environmentId })
					.catch(() => null),
				// The canvas can't place its cards without them.
				readProjectView() === "canvas" &&
					context.trpc.environment.connections
						.ensureData({ environmentId })
						.catch(() => null),
			]);
		}
	},
	pendingComponent: ProjectSkeleton,
	component: Page,
});

function Page() {
	const { projectId } = Route.useParams();
	return <ProjectPage key={projectId} />;
}
