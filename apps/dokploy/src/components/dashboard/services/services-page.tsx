import { useNavigate, useSearch } from "@tanstack/react-router";
import { Breadcrumbs } from "~/components/layouts/breadcrumbs";
import { cn } from "~/lib/utils";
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

	return (
		<div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-4 pt-10 pb-20 sm:px-8">
			<Breadcrumbs
				items={[
					{ label: "Services" },
					...(active?.view ? [{ label: active.label }] : []),
				]}
			/>
			<div className="flex flex-col gap-1.5">
				<span className="app-label">Workspace</span>
				<h1 className="text-[28px] leading-[1.05] font-medium tracking-[-0.03em]">
					Services
				</h1>
			</div>
			{permissions && !active && (
				<p className="text-sm text-muted-foreground">
					Your role can't see services.
				</p>
			)}
			{tabs.length > 1 && (
				<div className="flex gap-5 overflow-x-auto border-b border-border">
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
							className={cn(
								"border-b border-transparent pb-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
								tab === active && "border-foreground text-foreground",
							)}
						>
							{tab.label}
						</button>
					))}
				</div>
			)}
			{active && (
				<active.List
					search={search}
					onSearchChange={(changes) =>
						navigate({
							search: (prev) => ({ ...prev, ...changes }),
							replace: true,
						})
					}
				/>
			)}
		</div>
	);
};
