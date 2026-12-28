import { createFileRoute } from "@tanstack/react-router";
import { SettingsView } from "~/components/dashboard/settings/settings-view";

export const Route = createFileRoute("/_app/profile/sessions")({
	component: () => <SettingsView section="sessions" />,
});
