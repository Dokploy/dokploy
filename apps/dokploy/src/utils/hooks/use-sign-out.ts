import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { resetPostHog } from "~/components/shared/analytics";
import { authClient } from "~/lib/auth-client";
import { clearPricingSelection } from "~/lib/pricing-selection";

/**
 * Clearing the cache here would empty the page that is still on screen, so the login page
 * drops the old data once it has replaced it.
 */
export const useSignOut = () => {
	const navigate = useNavigate();
	const queryClient = useQueryClient();

	return async () => {
		clearPricingSelection();
		await authClient.signOut().catch(() => undefined);
		resetPostHog();
		// Otherwise the login page trusts the cached session and goes back to Home.
		await queryClient.invalidateQueries({ refetchType: "none" });
		await navigate({ to: "/" });
	};
};
