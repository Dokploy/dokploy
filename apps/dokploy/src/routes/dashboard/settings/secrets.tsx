import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowVaultProviders } from "~/components/dashboard/settings/vault/show-vault-providers";
import { pageTitle } from "~/lib/head";

export const Route = createFileRoute("/dashboard/settings/secrets")({
	beforeLoad: async ({ context }) => {
		const user = await context.trpc.user.get.fetch().catch(() => null);
		if ((user?.role ?? "member") === "member") {
			throw redirect({ to: "/" });
		}
	},
	loader: async ({ context }) => {
		await context.trpc.settings.isCloud.prefetch();
	},
	head: ({ matches }) => pageTitle(matches, "Secrets"),
	component: Page,
});

function Page() {
	return (
		<div className="flex flex-col gap-4 w-full">
			<ShowVaultProviders />
		</div>
	);
}
