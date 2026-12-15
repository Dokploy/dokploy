import { createFileRoute } from "@tanstack/react-router";
import { SettingsView } from "~/components/v2/settings/settings-view";

export const Route = createFileRoute("/_v2/settings/$section")({
	validateSearch: (
		search: Record<string, unknown>,
	): { checkout?: string; connected?: string; error?: string } => ({
		checkout: typeof search.checkout === "string" ? search.checkout : undefined,
		connected:
			search.connected === undefined ? undefined : String(search.connected),
		error: typeof search.error === "string" ? search.error : undefined,
	}),
	component: Page,
});

function Page() {
	const { section } = Route.useParams();
	return <SettingsView section={section} />;
}
