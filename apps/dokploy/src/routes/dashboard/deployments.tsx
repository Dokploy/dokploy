import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/dashboard/deployments")({
	validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
		tab: typeof search.tab === "string" ? search.tab : undefined,
	}),
	beforeLoad: ({ search }) => {
		throw redirect({
			to: "/dashboard/overview",
			search:
				search.tab === "queue"
					? { tab: "deployments", subtab: "queue" }
					: { tab: "deployments" },
		});
	},
});
