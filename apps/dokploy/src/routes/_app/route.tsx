import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { useEffect } from "react";
import { NoServerBanner } from "~/components/dashboard/billing/no-server-banner";
import { ImpersonationBar } from "~/components/dashboard/impersonation/impersonation-bar";
import { DemoBanner } from "~/components/layouts/demo-banner";
import { Header } from "~/components/layouts/header";
import { useHubSpotChat } from "~/components/shared/analytics";
import { installDemoToastGuard } from "~/lib/demo-notice";
import { api } from "~/utils/api";

export const Route = createFileRoute("/_app")({
	ssr: false,
	beforeLoad: async ({ context: { trpc }, location }) => {
		// One batched request instead of a round trip per check: the screen stays
		// blank until these resolve.
		const [session, currentUser, onboarding] = await Promise.all([
			trpc.user.session.fetch().catch(() => null),
			trpc.user.get.fetch().catch(() => null),
			trpc.project.onboardingStatus.fetch().catch(() => null),
			trpc.user.getPermissions.prefetch(),
			trpc.settings.isCloud.prefetch(),
			trpc.organization.active.prefetch(),
			trpc.organization.all.prefetch(),
		]);
		if (!session) {
			// An expired verification link lands here with ?error=; the login page shows it.
			const { error } = location.search as { error?: unknown };
			throw redirect({
				to: "/",
				search: typeof error === "string" ? { error } : {},
			});
		}
		if (currentUser?.signInBlock) {
			throw redirect({ to: "/sign-in-requirement" });
		}
		if (
			onboarding?.shouldShowOnboarding ||
			(onboarding?.requiresPlan && !onboarding.planSkipped)
		) {
			throw redirect({ to: "/onboarding" });
		}
	},
	component: AppLayout,
});

function AppLayout() {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: haveRootAccess } = api.user.haveRootAccess.useQuery();
	const { data: demo } = api.settings.demo.useQuery();

	useEffect(() => {
		if (demo) installDemoToastGuard();
	}, [demo]);
	const { data: hasChatSupport } = api.stripe.hasChatSupport.useQuery(
		undefined,
		{
			enabled: isCloud === true,
			refetchOnWindowFocus: false,
		},
	);
	useHubSpotChat(isCloud === true && hasChatSupport === true);

	return (
		<div className="flex min-h-screen flex-col bg-background text-foreground">
			<Header />
			{demo && <DemoBanner />}
			{isCloud === true && <NoServerBanner />}
			<main className="flex min-w-0 flex-1 flex-col">
				<Outlet />
			</main>
			{haveRootAccess === true && <ImpersonationBar />}
		</div>
	);
}
