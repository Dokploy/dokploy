import { createFileRoute, redirect } from "@tanstack/react-router";
import {
	type PricingSearch,
	validatePricingSearch,
} from "~/lib/pricing-selection";

// Links already sent by email (onboarding, sign-up verification) still point here.
export const Route = createFileRoute("/dashboard/home")({
	validateSearch: (
		search: Record<string, unknown>,
	): { onboarding?: string; error?: string } & PricingSearch => ({
		onboarding:
			typeof search.onboarding === "string" ? search.onboarding : undefined,
		error: typeof search.error === "string" ? search.error : undefined,
		...validatePricingSearch(search),
	}),
	beforeLoad: ({ search }) => {
		throw redirect({ to: "/onboarding", search });
	},
});
