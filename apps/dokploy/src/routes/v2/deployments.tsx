import { createFileRoute } from "@tanstack/react-router";
import { ShowOverviewDeployments } from "~/components/dashboard/overview/show-overview-deployments";

export const Route = createFileRoute("/v2/deployments")({
	validateSearch: (search: Record<string, unknown>): { subtab?: string } => ({
		subtab: typeof search.subtab === "string" ? search.subtab : undefined,
	}),
	component: Page,
});

function Page() {
	return (
		<div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-4 py-8 md:px-10">
			<header className="flex flex-col gap-2.5">
				<span className="v2-label">Workspace</span>
				<h1 className="text-[36px] leading-[1.05] font-medium tracking-[-0.04em]">
					Deployments
				</h1>
			</header>
			<ShowOverviewDeployments />
		</div>
	);
}
