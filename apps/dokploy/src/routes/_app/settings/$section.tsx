import { createFileRoute, redirect } from "@tanstack/react-router";
import { SettingsView } from "~/components/dashboard/settings/settings-view";
import { SettingsSkeleton } from "~/components/layouts/page-skeletons";

export const Route = createFileRoute("/_app/settings/$section")({
	validateSearch: (
		search: Record<string, unknown>,
	): {
		checkout?: string;
		connected?: string;
		error?: string;
		deployment?: string;
		backup?: string;
		event?: string;
	} => ({
		checkout: typeof search.checkout === "string" ? search.checkout : undefined,
		connected:
			search.connected === undefined ? undefined : String(search.connected),
		error: typeof search.error === "string" ? search.error : undefined,
		deployment:
			typeof search.deployment === "string" ? search.deployment : undefined,
		backup: typeof search.backup === "string" ? search.backup : undefined,
		event: typeof search.event === "string" ? search.event : undefined,
	}),
	// Account pages moved to /profile; old links and the account-linking callback still land here.
	beforeLoad: ({ params }) => {
		if (params.section === "profile") {
			throw redirect({ to: "/profile/setting", replace: true });
		}
		if (params.section === "sessions") {
			throw redirect({ to: "/profile/sessions", replace: true });
		}
	},
	pendingComponent: SettingsSkeleton,
	component: Page,
});

function Page() {
	const { section } = Route.useParams();
	return <SettingsView section={section} />;
}
