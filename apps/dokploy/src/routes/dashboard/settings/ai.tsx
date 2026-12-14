import { createFileRoute, redirect } from "@tanstack/react-router";
import { AiForm } from "~/components/dashboard/settings/ai-form";

export const Route = createFileRoute("/dashboard/settings/ai")({
	beforeLoad: async ({ context }) => {
		const user = await context.trpc.user.get.fetch().catch(() => null);
		if ((user?.role ?? "member") === "member") {
			throw redirect({ to: "/" });
		}
	},
	loader: async ({ context }) => {
		await context.trpc.settings.isCloud.prefetch();
	},
	component: Page,
});

function Page() {
	return (
		<div className="flex flex-col gap-4 w-full">
			<AiForm />
		</div>
	);
}
