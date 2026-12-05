import { createFileRoute, redirect } from "@tanstack/react-router";
import { LicenseKeySettings } from "~/components/proprietary/license-keys/license-key";
import { Card } from "~/components/ui/card";
import { pageTitle } from "~/lib/head";

export const Route = createFileRoute("/dashboard/settings/license")({
	beforeLoad: async ({ context }) => {
		const user = await context.trpc.user.get.fetch().catch(() => null);
		if (user?.role !== "owner") {
			throw redirect({ to: "/dashboard/settings/profile" });
		}
	},
	head: ({ matches }) => pageTitle(matches, "License"),
	component: Page,
});

function Page() {
	return (
		<div className="w-full">
			<div className="h-full rounded-xl max-w-5xl mx-auto flex flex-col gap-4">
				<Card className="h-full bg-sidebar p-1.5 sm:p-2.5 rounded-xl mx-auto w-full">
					<div className="rounded-xl bg-background shadow-md">
						<div className="p-4 sm:p-6">
							<LicenseKeySettings />
						</div>
					</div>
				</Card>
			</div>
		</div>
	);
}
