import { createFileRoute } from "@tanstack/react-router";
import { ShowApiKeys } from "~/components/dashboard/settings/api/show-api-keys";
import { LinkingAccount } from "~/components/dashboard/settings/linking-account/linking-account";
import { TransferOwnership } from "~/components/dashboard/settings/ownership/transfer-ownership";
import { DeleteAccount } from "~/components/dashboard/settings/profile/delete-account";
import { ProfileForm } from "~/components/dashboard/settings/profile/profile-form";
import { pageTitle } from "~/lib/head";
import { api } from "~/utils/api";

export const Route = createFileRoute("/dashboard/settings/profile")({
	loader: async ({ context }) => {
		await Promise.all([
			context.trpc.settings.isCloud.prefetch(),
			context.trpc.user.get.prefetch(),
		]);
	},
	head: ({ matches }) => pageTitle(matches, "Profile"),
	component: Page,
});

function Page() {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: user } = api.user.get.useQuery();

	return (
		<div className="w-full">
			<div className="h-full rounded-xl max-w-5xl mx-auto flex flex-col gap-4">
				<ProfileForm />
				{isCloud && <LinkingAccount />}
				{user?.isInstanceOwner && <TransferOwnership />}
				{permissions?.api.read && <ShowApiKeys />}
				<DeleteAccount />
			</div>
		</div>
	);
}
