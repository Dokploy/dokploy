import { ShowApiKeys } from "~/components/dashboard/settings/api/show-api-keys";
import { LinkingAccount } from "~/components/dashboard/settings/linking-account/linking-account";
import { TransferOwnership } from "~/components/dashboard/settings/ownership/transfer-ownership";
import { DeleteAccount } from "~/components/dashboard/settings/profile/delete-account";
import { ProfileForm } from "~/components/dashboard/settings/profile/profile-form";
import { api } from "~/utils/api";

export function ProfileSection() {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: user } = api.user.get.useQuery();

	return (
		<div className="flex flex-col gap-4">
			<ProfileForm />
			{isCloud && <LinkingAccount />}
			{user?.isInstanceOwner && <TransferOwnership />}
			{permissions?.api.read && <ShowApiKeys />}
			<DeleteAccount />
		</div>
	);
}
