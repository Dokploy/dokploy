import { useNavigate, useSearch } from "@tanstack/react-router";
import { Boxes } from "lucide-react";
import { HeaderTitle } from "~/components/layouts/header";
import { SectionCard } from "~/components/shared/section-card";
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
		<div className="flex w-full flex-1 flex-col p-4">
			<HeaderTitle>Services</HeaderTitle>
			<SectionCard
				icon={Boxes}
				title="Services"
				description="Services, domains, deployments and backups across all your projects"
			>
				<div className="flex flex-1 flex-col gap-6 p-4 sm:p-6">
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
			</SectionCard>
		</div>
	);
};
