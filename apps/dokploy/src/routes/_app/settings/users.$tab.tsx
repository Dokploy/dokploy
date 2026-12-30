import { createFileRoute } from "@tanstack/react-router";
import { SettingsView } from "~/components/dashboard/settings/settings-view";

export const Route = createFileRoute("/_app/settings/users/$tab")({
	component: Page,
});

function Page() {
	return <SettingsView section="users" />;
}
