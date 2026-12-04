import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowProjectAssignments } from "~/components/dashboard/settings/users/project-assignments/show-project-assignments";
import { SecuritySettings } from "~/components/dashboard/settings/users/security-settings";
import { ShowInvitations } from "~/components/dashboard/settings/users/show-invitations";
import { ShowUsers } from "~/components/dashboard/settings/users/show-users";
import { ManageCustomRoles } from "~/components/proprietary/roles/manage-custom-roles";
import { pageTitle } from "~/lib/head";
import { api } from "~/utils/api";

export const Route = createFileRoute("/dashboard/settings/users")({
	beforeLoad: async ({ context }) => {
		const permissions = await context.trpc.user.getPermissions
			.fetch()
			.catch(() => null);
		if (permissions && !permissions.member.read) {
			throw redirect({ to: "/" });
		}
	},
	loader: async ({ context }) => {
		await Promise.all([
			context.trpc.user.get.prefetch(),
			context.trpc.settings.isCloud.prefetch(),
		]);
	},
	head: ({ matches }) => pageTitle(matches, "Users"),
	component: Page,
});

function Page() {
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const isOwner = auth?.role === "owner";
	const isOwnerOrAdmin = isOwner || auth?.role === "admin";
	const canCreateMembers = permissions?.member.create ?? false;

	return (
		<div className="flex flex-col gap-4 w-full">
			<ShowUsers />
			{canCreateMembers && <ShowInvitations />}
			{isOwnerOrAdmin && <ShowProjectAssignments />}
			{isOwnerOrAdmin && <ManageCustomRoles />}
			{isOwner && <SecuritySettings />}
		</div>
	);
}
