import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowAuditLogs } from "~/components/proprietary/audit-logs/show-audit-logs";
import { pageTitle } from "~/lib/head";

export const Route = createFileRoute("/dashboard/settings/audit-logs")({
	beforeLoad: async ({ context }) => {
		const permissions = await context.trpc.user.getPermissions
			.fetch()
			.catch(() => null);
		if (permissions && !permissions.auditLog.read) {
			throw redirect({ to: "/dashboard/settings/profile" });
		}
	},
	head: ({ matches }) => pageTitle(matches, "Audit Logs"),
	component: Page,
});

function Page() {
	return (
		<div className="flex flex-col gap-4 w-full">
			<ShowAuditLogs />
		</div>
	);
}
