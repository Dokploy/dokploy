import { createFileRoute } from "@tanstack/react-router";
import {
	INFRA_SECTIONS,
	type InfraSection,
	Infrastructure,
} from "~/components/v2/infrastructure/infrastructure";

export const Route = createFileRoute("/_v2/infrastructure")({
	validateSearch: (
		search: Record<string, unknown>,
	): { serverId?: string; section?: InfraSection } => ({
		serverId: typeof search.serverId === "string" ? search.serverId : undefined,
		section: INFRA_SECTIONS.find((section) => section === search.section),
	}),
	component: Page,
});

function Page() {
	const { serverId, section } = Route.useSearch();
	return <Infrastructure serverId={serverId} section={section} />;
}
