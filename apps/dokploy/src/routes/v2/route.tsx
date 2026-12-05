import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { useEffect } from "react";
import { v2Session } from "~/components/v2/classic-redirect";
import { Header } from "~/components/v2/header";

export const Route = createFileRoute("/v2")({
	ssr: false,
	beforeLoad: async ({ context }) => {
		const session = await context.trpc.user.session.fetch().catch(() => null);
		if (!session) {
			throw redirect({ to: "/" });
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
	useEffect(() => {
		v2Session.active = true;
		return () => {
			v2Session.active = false;
		};
	}, []);

	return (
		<div className="flex min-h-screen flex-col bg-black text-v2-text">
			<Header />
			<main className="flex min-w-0 flex-1 flex-col">
				<Outlet />
			</main>
		</div>
	);
}
