import { createFileRoute, redirect } from "@tanstack/react-router";
import { SandboxDetail } from "~/components/dashboard/sandbox/sandbox-detail";
import { pageTitle } from "~/lib/head";

export const Route = createFileRoute("/dashboard/sandboxes/$sandboxId")({
	loader: async ({ context, params }) => {
		const sandbox = await context.trpc.sandbox.one
			.fetch({ sandboxId: params.sandboxId })
			.catch(() => null);
		if (!sandbox) {
			throw redirect({ to: "/" });
		}
		return { name: sandbox.name };
	},
	head: ({ matches, loaderData }) =>
		pageTitle(matches, `Sandbox: ${loaderData?.name}`),
	component: SandboxPage,
});

function SandboxPage() {
	const { sandboxId } = Route.useParams();
	return <SandboxDetail sandboxId={sandboxId} />;
}
