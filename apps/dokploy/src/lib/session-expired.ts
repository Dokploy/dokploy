import { toast } from "sonner";
import { authClient } from "./auth-client";

let pendingCheck: Promise<void> | null = null;

// UNAUTHORIZED is also returned when a signed-in user lacks a permission, so ask for the session.
const checkSession = async () => {
	const { data, error } = await authClient.getSession();
	if (data || error || window.location.pathname === "/") return;
	toast.error("Your session has expired", {
		id: "session-expired",
		description: "Sign in again to save your changes.",
		duration: Number.POSITIVE_INFINITY,
		action: {
			label: "Sign in",
			onClick: () => window.location.assign("/"),
		},
	});
};

export const notifyIfSessionExpired = () => {
	pendingCheck ??= checkSession().finally(() => {
		pendingCheck = null;
	});
	return pendingCheck;
};
