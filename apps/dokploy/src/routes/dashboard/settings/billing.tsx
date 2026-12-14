import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowBilling } from "~/components/dashboard/settings/billing/show-billing";
import { pageTitle } from "~/lib/head";

export const Route = createFileRoute("/dashboard/settings/billing")({
	beforeLoad: async ({ context }) => {
		const isCloud = await context.trpc.settings.isCloud.fetch();
		if (!isCloud) {
			throw redirect({ to: "/dashboard/home" });
		}
		const user = await context.trpc.user.get.fetch().catch(() => null);
		if (user?.role !== "owner") {
			throw redirect({ to: "/" });
		}
	},
	head: ({ matches }) => pageTitle(matches, "Billing"),
	component: Page,
});

function Page() {
	return <ShowBilling />;
}
