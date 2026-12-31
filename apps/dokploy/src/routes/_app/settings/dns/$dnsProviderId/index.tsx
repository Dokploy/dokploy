import { createFileRoute } from "@tanstack/react-router";
import { ShowDnsZones } from "~/components/dashboard/settings/dns/show-dns-zones";
import { SettingsView } from "~/components/dashboard/settings/settings-view";
import { SettingsSkeleton } from "~/components/layouts/page-skeletons";

export const Route = createFileRoute("/_app/settings/dns/$dnsProviderId/")({
	pendingComponent: SettingsSkeleton,
	component: Page,
});

function Page() {
	const { dnsProviderId } = Route.useParams();
	return (
		<SettingsView section="dns">
			<ShowDnsZones dnsProviderId={dnsProviderId} />
		</SettingsView>
	);
}
