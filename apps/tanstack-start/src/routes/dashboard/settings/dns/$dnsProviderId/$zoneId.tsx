import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowDnsRecords } from "~/components/dashboard/settings/dns/show-dns-records";
import { pageTitle } from "~/lib/head";

export const Route = createFileRoute(
	"/dashboard/settings/dns/$dnsProviderId/$zoneId",
)({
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
	const { dnsProviderId, zoneId } = Route.useParams();
	return <ShowDnsRecords dnsProviderId={dnsProviderId} zoneId={zoneId} />;
}
