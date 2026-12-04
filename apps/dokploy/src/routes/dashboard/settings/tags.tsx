import { createFileRoute, redirect } from "@tanstack/react-router";
import { TagManager } from "~/components/dashboard/settings/tags/tag-manager";

export const Route = createFileRoute("/dashboard/settings/tags")({
	beforeLoad: async ({ context }) => {
		const permissions = await context.trpc.user.getPermissions
			.fetch()
			.catch(() => null);
		if (permissions && !permissions.tag.read) {
			throw redirect({ to: "/" });
		}
	},
	loader: async ({ context }) => {
		await Promise.all([
			context.trpc.user.get.prefetch(),
			context.trpc.settings.isCloud.prefetch(),
		]);
	},
	component: Page,
});

function Page() {
	return (
		<div className="flex flex-col gap-4 w-full">
			<TagManager />
		</div>
	);
}
