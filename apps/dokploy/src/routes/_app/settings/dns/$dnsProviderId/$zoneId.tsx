import { createFileRoute } from "@tanstack/react-router";
import { ShowDnsRecords } from "~/components/dashboard/settings/dns/show-dns-records";
import { SettingsView } from "~/components/dashboard/settings/settings-view";
import { SettingsSkeleton } from "~/components/layouts/page-skeletons";

export const Route = createFileRoute(
	"/_app/settings/dns/$dnsProviderId/$zoneId",
)({
	pendingComponent: SettingsSkeleton,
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
