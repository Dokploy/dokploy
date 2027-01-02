import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { useEffect } from "react";
import { NoServerBanner } from "~/components/dashboard/billing/no-server-banner";
import { ImpersonationBar } from "~/components/dashboard/impersonation/impersonation-bar";
import { AppShell } from "~/components/layouts/app-shell";
import { DemoBanner } from "~/components/layouts/demo-banner";
import { AppSkeleton } from "~/components/layouts/page-skeletons";
import { useHubSpotChat } from "~/components/shared/analytics";
import { installDemoToastGuard } from "~/lib/demo-notice";
import { api } from "~/utils/api";

export const Route = createFileRoute("/_app")({
	ssr: false,
	beforeLoad: async ({ context, location, cause }) => {
		const { trpc } = context;
		// These checks run on every navigation, even opening a service. Once inside the app, the last answer
		// is used and refreshed in the background, so a click doesn't wait for the server.
		const load = async <T,>(query: {
			getData: () => T | undefined;
			prefetch: () => Promise<void>;
			fetch: () => Promise<T>;
		}) => {
			const known = cause === "stay" ? query.getData() : undefined;
			if (!known) return query.fetch().catch(() => null);
			void query.prefetch();
			return known;
		};
		const session = await load(trpc.user.session);
		if (!session) {
			// An expired verification link lands here with ?error=; the login page shows it.
			const { error } = location.search as { error?: unknown };
			throw redirect({
				to: "/",
				search: typeof error === "string" ? { error } : {},
			});
		}
		const [currentUser, onboarding] = await Promise.all([
			load(trpc.user.get),
			load(trpc.project.onboardingStatus),
		]);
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
	loader: async ({ context: { trpc } }) => {
		await Promise.allSettled([
			trpc.user.get.ensureData(),
			trpc.user.getPermissions.ensureData(),
			trpc.settings.isCloud.ensureData(),
			trpc.organization.active.ensureData(),
			trpc.organization.all.ensureData(),
		]);
	},
	pendingComponent: AppSkeleton,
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
		<AppShell
			banner={
				<>
					{demo && <DemoBanner />}
					{isCloud === true && <NoServerBanner />}
				</>
			}
		>
			<Outlet />
			{haveRootAccess === true && <ImpersonationBar />}
		</AppShell>
	);
}
