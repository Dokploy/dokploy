import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { DashboardLayout } from "~/components/layouts/dashboard-layout";

export const Route = createFileRoute("/dashboard")({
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
	},
	// What DashboardLayout renders on first paint (menu, breadcrumb, org switcher, banners).
	loader: async ({ context: { trpc } }) => {
		await Promise.allSettled([
			trpc.user.get.ensureData(),
			trpc.user.getPermissions.ensureData(),
			trpc.user.haveRootAccess.ensureData(),
			trpc.settings.isCloud.ensureData(),
			trpc.settings.getDokployVersion.ensureData(),
			trpc.whitelabeling.get.ensureData(),
			trpc.organization.active.ensureData(),
			trpc.organization.all.ensureData(),
			trpc.server.getServerTime.ensureData(),
		]);
	},
	component: DashboardRoute,
});

function DashboardRoute() {
	return (
		<DashboardLayout>
			<Outlet />
		</DashboardLayout>
	);
}
