import { createFileRoute, redirect } from "@tanstack/react-router";

// Emails already sent link to /dashboard/home?onboarding=...
export const Route = createFileRoute("/dashboard/home")({
	validateSearch: (
		search: Record<string, unknown>,
	): { onboarding?: string } => ({
		onboarding:
			typeof search.onboarding === "string" ? search.onboarding : undefined,
	}),
	beforeLoad: ({ search }) => {
		throw redirect({ to: "/onboarding", search });
	},
});
