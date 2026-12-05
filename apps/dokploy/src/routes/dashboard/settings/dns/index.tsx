import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowDnsProviders } from "~/components/dashboard/settings/dns/show-dns-providers";
import { pageTitle } from "~/lib/head";

export const Route = createFileRoute("/dashboard/settings/dns/")({
	beforeLoad: async ({ context }) => {
		const user = await context.trpc.user.get.fetch().catch(() => null);
		if ((user?.role ?? "member") === "member") {
			throw redirect({ to: "/" });
		}
	},
	loader: async ({ context }) => {
		await context.trpc.settings.isCloud.prefetch();
	},
	head: ({ matches }) => pageTitle(matches, "DNS Providers"),
	component: Page,
});

function Page() {
	return <ShowDnsProviders />;
}
