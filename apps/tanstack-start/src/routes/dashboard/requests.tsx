import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowRequests } from "~/components/dashboard/requests/show-requests";

export const Route = createFileRoute("/dashboard/requests")({
	beforeLoad: async ({ context }) => {
		if (await context.trpc.settings.isCloud.fetch()) {
			throw redirect({ to: "/dashboard/home" });
		}
	},
	component: Requests,
});

function Requests() {
	return <ShowRequests />;
}
