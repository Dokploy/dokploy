import { useNavigate, useSearch } from "@tanstack/react-router";
import { useRef } from "react";
import { SlidingPill } from "~/components/shared/sliding-pill";
import { TAB_BAR, TAB_PILL, tabItem } from "~/components/shared/tab-bar";
import { useSlideIn } from "~/lib/motion";
import { api } from "~/utils/api";
import { BackupsList } from "./backups-list";
import { DeploymentsList } from "./deployments-list";
import { DomainsList } from "./domains-list";
import { ServicesList } from "./services-list";

export interface ServicesSearch {
	view?: "domains" | "deployments" | "backups";
	q?: string;
	status?: string;
	project?: string;
	type?: string;
	server?: string;
	destination?: string;
	service?: string;
	sort?: string;
}

export interface ListProps {
	search: ServicesSearch;
	onSearchChange: (changes: Partial<ServicesSearch>) => void;
}

export const ServicesPage = () => {
	const search = useSearch({ from: "/_app/services" });
	const navigate = useNavigate({ from: "/services" });
	const { data: permissions } = api.user.getPermissions.useQuery();

	const tabs = [
		{
			view: undefined,
			label: "Services",
			allowed: permissions?.service.read,
			List: ServicesList,
		},
		{
			view: "domains" as const,
			label: "Domains",
			allowed: permissions?.domain.read,
			List: DomainsList,
		},
		{
			view: "deployments" as const,
			label: "Deployments",
			allowed: permissions?.deployment.read,
			List: DeploymentsList,
		},
		{
			view: "backups" as const,
			label: "Backups",
			allowed: permissions?.backup.read || permissions?.volumeBackup.read,
			List: BackupsList,
		},
	].filter((tab) => tab.allowed);
	const active = tabs.find((tab) => tab.view === search.view) ?? tabs[0];
	const contentRef = useRef<HTMLDivElement>(null);
	useSlideIn(contentRef, {
		id: active?.label,
		index: active ? tabs.indexOf(active) : 0,
	});

	return (
		<div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5 px-4 pt-6 pb-20 sm:px-6">
			<h1 className="text-xl font-semibold tracking-[-0.01em]">Overview</h1>
			{permissions && !active && (
				<p className="text-sm text-muted-foreground">
					Your role can't see services.
				</p>
			)}
			{tabs.length > 1 && (
				<div className={TAB_BAR}>
					<SlidingPill className={TAB_PILL} />
					{tabs.map((tab) => (
						<button
							key={tab.label}
							type="button"
							aria-pressed={tab === active}
							onClick={() =>
								navigate({
									search: {
										view: tab.view,
										q: search.q,
										project:
											tab.view === "deployments" || tab.view === "backups"
												? undefined
												: search.project,
									},
								})
							}
							className={tabItem(tab === active)}
						>
							{tab.label}
						</button>
					))}
				</div>
			)}
			{active && (
				<div ref={contentRef} className="flex min-w-0 flex-col gap-5">
					<active.List
						search={search}
						onSearchChange={(changes) =>
							navigate({
								search: (prev) => ({ ...prev, ...changes }),
								replace: true,
							})
						}
					/>
				</div>
			)}
		</div>
	);
};
