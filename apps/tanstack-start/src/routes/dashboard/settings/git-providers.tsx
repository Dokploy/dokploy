import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowGitProviders } from "~/components/dashboard/settings/git/show-git-providers";
import { pageTitle } from "~/lib/head";

export const Route = createFileRoute("/dashboard/settings/git-providers")({
	validateSearch: (
		search: Record<string, unknown>,
	): { connected?: boolean; error?: string } => ({
		connected:
			search.connected === true || search.connected === "true"
				? true
				: undefined,
		error: typeof search.error === "string" ? search.error : undefined,
	}),
	beforeLoad: async ({ context }) => {
		const permissions = await context.trpc.user.getPermissions
			.fetch()
			.catch(() => null);
		if (permissions && !permissions.gitProviders.read) {
			throw redirect({ to: "/" });
		}
	},
	loader: async ({ context }) => {
		await Promise.all([
			context.trpc.user.get.prefetch(),
			context.trpc.project.all.prefetch(),
			context.trpc.settings.isCloud.prefetch(),
		]);
	},
	head: ({ matches }) => pageTitle(matches, "Git Providers"),
	component: Page,
});

function Page() {
	return (
		<div className="flex flex-col gap-4 w-full">
			<ShowGitProviders />
		</div>
	);
}
