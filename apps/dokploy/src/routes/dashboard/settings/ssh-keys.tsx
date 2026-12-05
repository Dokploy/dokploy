import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowDestinations } from "~/components/dashboard/settings/ssh-keys/show-ssh-keys";
import { pageTitle } from "~/lib/head";

export const Route = createFileRoute("/dashboard/settings/ssh-keys")({
	beforeLoad: async ({ context }) => {
		const permissions = await context.trpc.user.getPermissions
			.fetch()
			.catch(() => null);
		if (permissions && !permissions.sshKeys.read) {
			throw redirect({ to: "/" });
		}
	},
	loader: async ({ context }) => {
		await Promise.all([
			context.trpc.project.all.prefetch(),
			context.trpc.settings.isCloud.prefetch(),
		]);
	},
	head: ({ matches }) => pageTitle(matches, "SSH Keys"),
	component: Page,
});

function Page() {
	return (
		<div className="flex flex-col gap-4 w-full">
			<ShowDestinations />
		</div>
	);
}
