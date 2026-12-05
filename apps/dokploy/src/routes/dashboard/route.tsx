import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { DashboardLayout } from "~/components/layouts/dashboard-layout";
import { redirectToV2, v2Session } from "~/components/v2/classic-redirect";

export const Route = createFileRoute("/dashboard")({
	ssr: false,
	beforeLoad: async ({ context, location }) => {
		if (v2Session.active) {
			const target = redirectToV2(location.pathname, location.search);
			if (target) throw target;
		}
		const session = await context.trpc.user.session.fetch().catch(() => null);
		if (!session) {
			throw redirect({ to: "/" });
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
