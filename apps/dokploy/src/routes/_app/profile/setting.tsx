import { createFileRoute } from "@tanstack/react-router";
import { SettingsView } from "~/components/dashboard/settings/settings-view";
import { SettingsSkeleton } from "~/components/layouts/page-skeletons";

export const Route = createFileRoute("/_app/profile/setting")({
	pendingComponent: SettingsSkeleton,
	component: () => <SettingsView section="profile" />,
});
