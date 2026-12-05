import { createFileRoute } from "@tanstack/react-router";
import { ProjectPage } from "~/components/v2/project/project-page";

const optionalString = (value: unknown) =>
	typeof value === "string" ? value : undefined;

export const Route = createFileRoute("/v2/project/$projectId")({
	validateSearch: (
		search: Record<string, unknown>,
	): { environmentId?: string; service?: string; tab?: string } => ({
		environmentId: optionalString(search.environmentId),
		service: optionalString(search.service),
		tab: optionalString(search.tab),
	}),
	component: ProjectPage,
});
