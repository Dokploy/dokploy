import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowDnsZones } from "~/components/dashboard/settings/dns/show-dns-zones";
import { pageTitle } from "~/lib/head";

export const Route = createFileRoute("/dashboard/settings/dns/$dnsProviderId/")(
	{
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
	},
);

function Page() {
	const { dnsProviderId } = Route.useParams();
	return <ShowDnsZones dnsProviderId={dnsProviderId} />;
}
