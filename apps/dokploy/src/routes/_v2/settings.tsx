import { createFileRoute } from "@tanstack/react-router";
import { SettingsView } from "~/components/v2/settings/settings-view";

export const Route = createFileRoute("/_v2/settings")({
	validateSearch: (search: Record<string, unknown>): { section?: string } => ({
		section: typeof search.section === "string" ? search.section : undefined,
	}),
	component: Page,
});

function Page() {
	const { section } = Route.useSearch();
	return <SettingsView section={section} />;
}
