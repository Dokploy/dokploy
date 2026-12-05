import { ShowProjectAssignments } from "~/components/dashboard/settings/users/project-assignments/show-project-assignments";
import { SecuritySettings } from "~/components/dashboard/settings/users/security-settings";
import { ShowInvitations } from "~/components/dashboard/settings/users/show-invitations";
import { ShowUsers } from "~/components/dashboard/settings/users/show-users";
import { ManageCustomRoles } from "~/components/proprietary/roles/manage-custom-roles";
import { api } from "~/utils/api";

export function UsersSection() {
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const isOwner = auth?.role === "owner";
	const isOwnerOrAdmin = isOwner || auth?.role === "admin";

	return (
		<div className="flex flex-col gap-4">
			<ShowUsers />
			{permissions?.member.create && <ShowInvitations />}
			{isOwnerOrAdmin && <ShowProjectAssignments />}
			{isOwnerOrAdmin && <ManageCustomRoles />}
			{isOwner && <SecuritySettings />}
		</div>
	);
}
