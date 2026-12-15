import { createFileRoute } from "@tanstack/react-router";
import { SettingsView } from "~/components/v2/settings/settings-view";

export const Route = createFileRoute("/_v2/settings/$section")({
	component: Page,
});

function Page() {
	const { section } = Route.useParams();
	return <SettingsView section={section} />;
}
