import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { Header } from "~/components/v2/header";

export const Route = createFileRoute("/_v2")({
	ssr: false,
	beforeLoad: async ({ context }) => {
		const session = await context.trpc.user.session.fetch().catch(() => null);
		if (!session) {
			throw redirect({ to: "/" });
		}
		const onboarding = await context.trpc.project.onboardingStatus
			.fetch()
			.catch(() => null);
		if (onboarding?.shouldShowOnboarding || onboarding?.requiresPlan) {
			throw redirect({ to: "/dashboard/home" });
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
	component: V2Layout,
});

function V2Layout() {
	return (
		<div className="flex min-h-screen flex-col bg-v2-bg text-v2-text">
			<Header />
			<main className="flex min-w-0 flex-1 flex-col">
				<Outlet />
			</main>
		</div>
	);
}
