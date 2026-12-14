import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowNotifications } from "~/components/dashboard/settings/notifications/show-notifications";
import { pageTitle } from "~/lib/head";

export const Route = createFileRoute("/dashboard/settings/notifications")({
	beforeLoad: async ({ context }) => {
		const user = await context.trpc.user.get.fetch().catch(() => null);
		if ((user?.role ?? "member") === "member") {
			throw redirect({ to: "/" });
		}
	},
	loader: async ({ context }) => {
		await context.trpc.settings.isCloud.prefetch();
	},
	head: ({ matches }) => pageTitle(matches, "Notifications"),
	component: Page,
});

function Page() {
	return (
		<div className="flex flex-col gap-4 w-full">
			<ShowNotifications />
		</div>
	);
}
