import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { api } from "~/utils/api";
import { useWhitelabeling } from "~/utils/hooks/use-whitelabeling";
import { ImpersonationBar } from "../dashboard/impersonation/impersonation-bar";
import { useHubSpotChat } from "../shared/analytics";
import Page from "./side";

const PAGES_WITHOUT_PLAN = [
	"/dashboard/settings/billing",
	"/dashboard/settings/profile",
];

interface Props {
	children: React.ReactNode;
	metaName?: string;
}

export const DashboardLayout = ({ children, metaName }: Props) => {
	const navigate = useNavigate();
	const pathname = useRouterState({
		select: (s) => (s.resolvedLocation ?? s.location).pathname,
	});
	const { data: haveRootAccess } = api.user.haveRootAccess.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { config: whitelabeling } = useWhitelabeling();
	const appName = whitelabeling?.appName || "Dokploy";
	const { data: currentPlan } = api.stripe.getCurrentPlan.useQuery(undefined, {
		enabled: isCloud === true,
		refetchOnWindowFocus: false,
		refetchOnMount: false,
		refetchOnReconnect: false,
	});

	const isChatEnabled = isCloud === true && currentPlan === "startup";
	useHubSpotChat(isChatEnabled);

	const { data: onboardingStatus } = api.project.onboardingStatus.useQuery();
	const shouldRedirectToOnboarding =
		pathname !== "/dashboard/home" &&
		!PAGES_WITHOUT_PLAN.includes(pathname) &&
		(onboardingStatus?.shouldShowOnboarding === true ||
			onboardingStatus?.requiresPlan === true);

	useEffect(() => {
		if (shouldRedirectToOnboarding) {
			navigate({ to: "/dashboard/home", replace: true });
		}
	}, [shouldRedirectToOnboarding, navigate]);

	if (shouldRedirectToOnboarding) {
		return null;
	}

	return (
		<>
			{metaName && (
				<title>
					{metaName} | {appName}
				</title>
			)}
			<Page>{children}</Page>
			{haveRootAccess === true && <ImpersonationBar />}
		</>
	);
};
