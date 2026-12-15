import { createFileRoute } from "@tanstack/react-router";
import { Infrastructure } from "~/components/v2/infrastructure/infrastructure";
import {
	INFRA_SECTIONS,
	type InfraSection,
} from "~/components/v2/infrastructure/sections";

export const Route = createFileRoute("/_v2/infrastructure/{-$serverId}")({
	validateSearch: (
		search: Record<string, unknown>,
	): { section?: InfraSection } => ({
		section: INFRA_SECTIONS.find((section) => section === search.section),
	}),
	component: Page,
});

function Page() {
	const { serverId } = Route.useParams();
	const { section } = Route.useSearch();
	return <Infrastructure serverId={serverId} section={section} />;
}
