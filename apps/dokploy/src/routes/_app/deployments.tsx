import { createFileRoute } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { useState } from "react";
import { ShowQueueTable } from "~/components/dashboard/deployments/show-queue-table";
import { DeploymentsTable } from "~/components/dashboard/projects/recent-deployments";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

export const Route = createFileRoute("/_app/deployments")({
	component: DeploymentsPage,
});

const VIEWS = ["all", "running", "error", "queue"] as const;
const VIEW_LABEL: Record<(typeof VIEWS)[number], string> = {
	all: "All",
	running: "Building",
	error: "Failed",
	queue: "Queue",
};

function DeploymentsPage() {
	const [view, setView] = useState<(typeof VIEWS)[number]>("all");
	const [query, setQuery] = useState("");
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canRead = !!permissions?.deployment.read;
	const { data: deployments } = api.deployment.allCentralized.useQuery(
		undefined,
		{ enabled: canRead, refetchInterval: 10000 },
	);

	const needle = query.trim().toLowerCase();
	const filtered = (deployments ?? []).filter((deployment) => {
		if (view !== "all" && deployment.status !== view) return false;
		if (!needle) return true;
		const service = deployment.application ?? deployment.compose;
		return [service?.name, service?.environment.project.name, deployment.title]
			.filter(Boolean)
			.some((value) => value?.toLowerCase().includes(needle));
	});

	return (
		<div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-4 pt-10 pb-20 sm:px-8">
			<div className="flex flex-col gap-1.5">
				<span className="app-label">Workspace</span>
				<h1 className="text-[28px] leading-[1.05] font-medium tracking-[-0.03em]">
					Deployments
				</h1>
			</div>
			{!permissions ? null : !canRead ? (
				<p className="text-sm text-muted-foreground">
					Your role can't see deployments.
				</p>
			) : (
				<>
					<div className="flex flex-wrap items-center gap-2">
						<div className="relative w-full max-w-xs">
							<Input
								value={query}
								onChange={(e) => setQuery(e.target.value)}
								placeholder="Search deployments"
								className="pl-9"
								disabled={view === "queue"}
							/>
							<SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground/70" />
						</div>
						{VIEWS.map((item) => (
							<button
								key={item}
								type="button"
								onClick={() => setView(item)}
								className={cn(
									"h-9 rounded-md border border-border px-3 font-sans text-[11px] uppercase tracking-[0.08em] text-muted-foreground transition-colors hover:text-foreground",
									view === item && "bg-foreground/10 text-foreground",
								)}
							>
								{VIEW_LABEL[item]}
							</button>
						))}
					</div>
					{view === "queue" ? (
						<ShowQueueTable />
					) : (
						<DeploymentsTable
							deployments={filtered}
							empty={
								!deployments
									? "Loading deployments…"
									: deployments.length
										? "No deployments match."
										: "No deployments yet."
							}
						/>
					)}
				</>
			)}
		</div>
	);
}
