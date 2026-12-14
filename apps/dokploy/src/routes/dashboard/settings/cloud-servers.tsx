import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowCloudServers } from "~/components/dashboard/settings/billing/show-cloud-servers";
import { pageTitle } from "~/lib/head";

export const Route = createFileRoute("/dashboard/settings/cloud-servers")({
	validateSearch: (search: Record<string, unknown>): { checkout?: string } => ({
		checkout: typeof search.checkout === "string" ? search.checkout : undefined,
	}),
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
	head: ({ matches }) => pageTitle(matches, "Cloud Servers"),
	component: Page,
});

function Page() {
	return <ShowCloudServers />;
}
