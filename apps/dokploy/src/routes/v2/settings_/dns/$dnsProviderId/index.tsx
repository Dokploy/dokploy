import { createFileRoute } from "@tanstack/react-router";
import { ShowDnsZones } from "~/components/dashboard/settings/dns/show-dns-zones";
import { SettingsView } from "~/components/v2/settings/settings-view";

export const Route = createFileRoute("/v2/settings_/dns/$dnsProviderId/")({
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
