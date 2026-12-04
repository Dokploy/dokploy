import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowServers } from "~/components/dashboard/settings/servers/show-servers";
import { pageTitle } from "~/lib/head";

export const Route = createFileRoute("/dashboard/settings/servers")({
	validateSearch: (
		search: Record<string, unknown>,
	): { success?: boolean; terminal?: string } => ({
		success:
			search.success === true || search.success === "true" ? true : undefined,
		terminal: typeof search.terminal === "string" ? search.terminal : undefined,
	}),
	beforeLoad: async ({ context }) => {
		const user = await context.trpc.user.get.fetch().catch(() => null);
		if ((user?.role ?? "member") === "member") {
			throw redirect({ to: "/dashboard/settings/profile" });
		}
	},
	loader: async ({ context }) => {
		await context.trpc.settings.isCloud.prefetch();
	},
	head: ({ matches }) => pageTitle(matches, "Servers"),
	component: Page,
});

function Page() {
	return (
		<div className="flex flex-col gap-4 w-full">
			<ShowServers />
		</div>
	);
}
