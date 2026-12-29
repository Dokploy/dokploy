import { createFileRoute } from "@tanstack/react-router";
import { ShowDnsRecords } from "~/components/dashboard/settings/dns/show-dns-records";
import { SettingsView } from "~/components/dashboard/settings/settings-view";

export const Route = createFileRoute(
	"/_app/settings/dns/$dnsProviderId/$zoneId",
)({
	component: Page,
});

function Page() {
	const { dnsProviderId, zoneId } = Route.useParams();
	return (
		<SettingsView section="dns">
			<ShowDnsRecords dnsProviderId={dnsProviderId} zoneId={zoneId} />
		</SettingsView>
	);
}
