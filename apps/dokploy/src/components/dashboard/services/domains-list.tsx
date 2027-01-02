import { Link } from "@tanstack/react-router";
import { ExternalLink, Globe, SearchX } from "lucide-react";
import { useState } from "react";
import {
	EmptyState,
	LIST_ROW,
	LIST_TD,
	ListLoader,
	ListTable,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";
import { ListFilters } from "./list-filters";
import type { ListProps } from "./services-page";

type Domain = RouterOutputs["overview"]["domains"][number];

const PAGE_SIZE = 100;

const STATUSES: {
	value?: string;
	label: string;
	matches: (domain: Domain) => boolean;
}[] = [
	{ label: "All", matches: () => true },
	{ value: "https", label: "HTTPS", matches: (domain) => domain.https },
	{ value: "http", label: "HTTP", matches: (domain) => !domain.https },
	{
		value: "disabled",
		label: "Disabled",
		matches: (domain) => !domain.enabled,
	},
];

export const DomainsList = ({ search, onSearchChange }: ListProps) => {
	const { data: domains, isPending, error } = api.overview.domains.useQuery();
	const [limit, setLimit] = useState(PAGE_SIZE);

	if (isPending) return <ListLoader rows={6} />;
	if (error) {
		return <p className="text-sm text-destructive">{error.message}</p>;
	}
	if (domains.length === 0) {
		return (
			<EmptyState
				icon={Globe}
				title="No domains yet"
				description="Domains you add to your services show up here."
				action={
					<Button size="sm" asChild>
						<Link to="/projects">Go to projects</Link>
					</Button>
				}
			/>
		);
	}

	const projects = new Map(domains.map((d) => [d.projectId, d.projectName]));
	const term = search.q?.trim().toLowerCase() ?? "";
	const matching = domains
		.filter(
			(domain) =>
				(!search.project || domain.projectId === search.project) &&
				[domain.host, domain.serviceName, domain.projectName].some((value) =>
					value.toLowerCase().includes(term),
				),
		)
		.sort((a, b) => a.host.localeCompare(b.host));
	const status = STATUSES.find(({ value }) => value === search.status);
	const shown = status ? matching.filter(status.matches) : matching;

	return (
		<>
			<ListFilters
				search={search}
				onSearchChange={onSearchChange}
				placeholder="Search domains"
				statuses={STATUSES.map(({ value, label, matches }) => ({
					value,
					label,
					count: matching.filter(matches).length,
				}))}
				filters={[
					{
						key: "project",
						label: "Project",
						all: "All projects",
						options: [...projects].map(([value, label]) => ({ value, label })),
					},
				]}
			/>
			{shown.length === 0 ? (
				<EmptyState
					icon={SearchX}
					title="No domains match"
					action={
						<Button
							size="sm"
							variant="outline"
							onClick={() =>
								onSearchChange({
									q: undefined,
									status: undefined,
									project: undefined,
								})
							}
						>
							Clear filters
						</Button>
					}
				/>
			) : (
				<ListTable
					columns={["Domain", "Service", "Port", "Protocol"]}
					className="max-lg:[&_:is(th,td):nth-child(3)]:hidden max-md:[&_:is(th,td):nth-child(4)]:hidden"
				>
					{shown.slice(0, limit).map((domain) => {
						const path = domain.path && domain.path !== "/" ? domain.path : "";
						return (
							<tr
								key={domain.domainId}
								className={cn(LIST_ROW, !domain.enabled && "opacity-60")}
							>
								<td className={LIST_TD}>
									<div className="flex items-center gap-2">
										<a
											href={`${domain.https ? "https" : "http"}://${domain.host}${path}`}
											target="_blank"
											rel="noopener noreferrer"
											className="inline-flex items-center gap-1.5 text-sm font-medium [overflow-wrap:anywhere] hover:underline"
										>
											{domain.host}
											{path}
											<ExternalLink className="size-3 shrink-0 text-muted-foreground" />
										</a>
										{domain.domainType === "preview" && (
											<StatusPill>Preview</StatusPill>
										)}
										{!domain.enabled && <StatusPill>Disabled</StatusPill>}
									</div>
								</td>
								<td className={LIST_TD}>
									<div className="flex flex-col gap-0.5">
										<Link
											to="/project/$projectId"
											params={{ projectId: domain.projectId }}
											search={{
												environmentId: domain.environmentId,
												service: domain.serviceOwnerId,
												tab: "domains",
											}}
											className="text-sm font-medium hover:underline"
										>
											{domain.serviceName}
										</Link>
										<span className="text-xs text-muted-foreground">
											{domain.projectName} / {domain.environmentName}
										</span>
									</div>
								</td>
								<td
									className={cn(LIST_TD, "tabular-nums text-muted-foreground")}
								>
									{domain.port ?? "—"}
								</td>
								<td className={LIST_TD}>
									<StatusPill tone={domain.https ? "success" : "muted"}>
										{domain.https ? "HTTPS" : "HTTP"}
									</StatusPill>
								</td>
							</tr>
						);
					})}
				</ListTable>
			)}
			{shown.length > limit && (
				<Button
					variant="outline"
					size="sm"
					className="self-center"
					onClick={() => setLimit(limit + PAGE_SIZE)}
				>
					Show more ({shown.length - limit} left)
				</Button>
			)}
		</>
	);
};
