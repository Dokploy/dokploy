import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/settings/")({
	validateSearch: (search: Record<string, unknown>): { section?: string } => ({
		section: typeof search.section === "string" ? search.section : undefined,
	}),
	beforeLoad: ({ search }) => {
		throw redirect({
			to: "/settings/$section",
			params: { section: search.section ?? "profile" },
			replace: true,
		});
	},
});
