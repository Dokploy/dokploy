import { createFileRoute, redirect } from "@tanstack/react-router";
import { SandboxDetail } from "~/components/dashboard/sandbox/sandbox-detail";

export const Route = createFileRoute("/v2/sandbox/$sandboxId")({
	loader: async ({ context, params }) => {
		const sandbox = await context.trpc.sandbox.one
			.fetch({ sandboxId: params.sandboxId })
			.catch(() => null);
		if (!sandbox) {
			throw redirect({
				to: "/v2/infrastructure",
				search: { section: "sandboxes" },
			});
		}
	},
	component: Page,
});

function Page() {
	const { sandboxId } = Route.useParams();
	return (
		<div className="mx-auto w-full max-w-[1200px] px-4 py-8 md:px-10">
			<SandboxDetail sandboxId={sandboxId} />
		</div>
	);
}
