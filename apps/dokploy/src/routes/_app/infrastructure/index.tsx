import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/infrastructure/")({
	validateSearch: (search: Record<string, unknown>): { addServer?: boolean } =>
		search.addServer === true || search.addServer === "true"
			? { addServer: true }
			: {},
	component: () => null,
});
