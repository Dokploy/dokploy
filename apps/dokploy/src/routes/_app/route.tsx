import {
	createFileRoute,
	Outlet,
	redirect,
	useLocation,
} from "@tanstack/react-router";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { NoServerBanner } from "~/components/dashboard/billing/no-server-banner";
import { ImpersonationBar } from "~/components/dashboard/impersonation/impersonation-bar";
import { AppSidebar } from "~/components/layouts/app-sidebar";
import { DemoBanner } from "~/components/layouts/demo-banner";
import { Header } from "~/components/layouts/header";
import { useHubSpotChat } from "~/components/shared/analytics";
import { installDemoToastGuard } from "~/lib/demo-notice";
import { api } from "~/utils/api";

export const Route = createFileRoute("/_app")({
	ssr: false,
	beforeLoad: async ({ context, location }) => {
		const session = await context.trpc.user.session.fetch().catch(() => null);
		if (!session) {
			// An expired verification link lands here with ?error=; the login page shows it.
			const { error } = location.search as { error?: unknown };
			throw redirect({
				to: "/",
				search: typeof error === "string" ? { error } : {},
			});
		}
		const currentUser = await context.trpc.user.get.fetch().catch(() => null);
		if (currentUser?.signInBlock) {
			throw redirect({ to: "/sign-in-requirement" });
		}
		const onboarding = await context.trpc.project.onboardingStatus
			.fetch()
			.catch(() => null);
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
	component: AppLayout,
});

const SIDEBAR_KEY = "sidebar-collapsed";

function AppLayout() {
	const [collapsed, setCollapsed] = useState(
		() => localStorage.getItem(SIDEBAR_KEY) === "true",
	);
	const [mobileOpen, setMobileOpen] = useState(false);
	const href = useLocation({ select: (l) => l.href });

	const previousHref = useRef(href);
	useEffect(() => {
		// Entering settings swaps the menu for its sections, so it stays open to pick one.
		const enteringSettings =
			href.startsWith("/settings") &&
			!previousHref.current.startsWith("/settings/");
		if (!enteringSettings) setMobileOpen(false);
		previousHref.current = href;
	}, [href]);
	useEffect(
		() => localStorage.setItem(SIDEBAR_KEY, String(collapsed)),
		[collapsed],
	);
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key.toLowerCase() !== "b" || !(e.metaKey || e.ctrlKey)) return;
			// Ctrl+B belongs to the shell (tmux prefix) and to text editors.
			if (
				(e.target as HTMLElement).closest(
					"input, textarea, [contenteditable=true]",
				)
			) {
				return;
			}
			e.preventDefault();
			setCollapsed((prev) => !prev);
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, []);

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
		<div
			style={
				{ "--sidebar-width": collapsed ? "3.25rem" : "15rem" } as CSSProperties
			}
			className="flex min-h-screen bg-background text-foreground"
		>
			<AppSidebar
				collapsed={collapsed}
				mobileOpen={mobileOpen}
				onMobileOpenChange={setMobileOpen}
			/>
			<div className="flex min-w-0 flex-1 flex-col">
				<Header
					onToggleSidebar={() => setCollapsed((prev) => !prev)}
					onOpenMobileSidebar={() => setMobileOpen(true)}
				/>
				{demo && <DemoBanner />}
				{isCloud === true && <NoServerBanner />}
				<main className="flex min-w-0 flex-1 flex-col">
					<Outlet />
				</main>
			</div>
			{haveRootAccess === true && <ImpersonationBar />}
		</div>
	);
}
