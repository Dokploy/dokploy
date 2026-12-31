import { createFileRoute } from "@tanstack/react-router";
import { SettingsView } from "~/components/dashboard/settings/settings-view";
import { SettingsSkeleton } from "~/components/layouts/page-skeletons";

export const Route = createFileRoute("/_app/settings/users/$tab")({
	pendingComponent: SettingsSkeleton,
	component: Page,
});

function Page() {
	return <SettingsView section="users" />;
}
