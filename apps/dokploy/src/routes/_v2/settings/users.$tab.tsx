import { createFileRoute } from "@tanstack/react-router";
import { SettingsView } from "~/components/v2/settings/settings-view";

export const Route = createFileRoute("/_v2/settings/users/$tab")({
	component: Page,
});

function Page() {
	return <SettingsView section="users" />;
}
