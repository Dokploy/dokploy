import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { ServiceBadge } from "~/components/dashboard/project/service-badge";
import { ServiceStatus } from "~/components/dashboard/project/service-status";
import { userName } from "~/components/shared/user-picker";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Collapsible, CollapsibleContent } from "~/components/ui/collapsible";
import { cn, pluralize } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";
import { extractServices, type Services } from "../add-permissions";
import { ProjectAccessDialog } from "./project-access-dialog";

type OrganizationProject =
	RouterOutputs["project"]["allForPermissions"][number];

type TreeService = Services;
interface TreeEnvironment {
	environmentId: string;
	name: string;
	isDefault: boolean;
	assignedTo: string | null;
	services: TreeService[];
}
export interface TreeProject {
	projectId: string;
	name: string;
	assignedTo: string | null;
	environments: TreeEnvironment[];
}

/** Shapes the permissions tree (projects → environments → services) for this view. */
const toProjectTree = (projects: OrganizationProject[]): TreeProject[] =>
	projects.map((project) => ({
		projectId: project.projectId,
		name: project.name,
		assignedTo: project.assignedTo,
		environments: project.environments.map((environment) => ({
			environmentId: environment.environmentId,
			name: environment.name,
			isDefault: environment.isDefault,
			assignedTo: environment.assignedTo,
			services: extractServices(environment).sort((a, b) =>
				a.name.localeCompare(b.name),
			),
		})),
	}));

/** Display names of current organization members, keyed by user id. */
type AssigneeNames = Map<string, string>;

const assigneeLabel = (assignedTo: string | null, names: AssigneeNames) => {
	if (!assignedTo) return "Unassigned";
	return names.get(assignedTo) ?? "Removed user";
};

/** The organization's projects with member names; shared by the Project Assignments card and the remove-user popup. */
export const useProjectTree = (enabled = true) => {
	const { data, isPending } = api.project.allForPermissions.useQuery(
		undefined,
		{ enabled },
	);
	const { data: members, isPending: isMembersPending } = api.user.all.useQuery(
		undefined,
		{ enabled },
	);
	const projects = useMemo(() => toProjectTree(data ?? []), [data]);
	const assigneeNames: AssigneeNames = useMemo(
		() =>
			new Map(
				(members ?? []).map((member) => [
					member.user.id,
					userName(member.user) || member.user.email,
				]),
			),
		[members],
	);
	return {
		projects,
		assigneeNames,
		members: members ?? [],
		isPending: isPending || isMembersPending,
	};
};

export interface Selection {
	projects: Set<string>;
	environments: Set<string>;
	services: Set<string>;
}

export const emptySelection = (): Selection => ({
	projects: new Set(),
	environments: new Set(),
	services: new Set(),
});

export const selectionSize = (selection: Selection) =>
	selection.projects.size +
	selection.environments.size +
	selection.services.size;

interface Match {
	project: (project: TreeProject) => boolean;
	environment: (environment: TreeEnvironment, project: TreeProject) => boolean;
	service: (
		service: TreeService,
		environment: TreeEnvironment,
		project: TreeProject,
	) => boolean;
}

/** Keeps items that match, plus the parents of matching items as context. */
export const filterTree = (projects: TreeProject[], match: Match) =>
	projects.flatMap((project) => {
		const environments = project.environments.flatMap((environment) => {
			const services = environment.services.filter((service) =>
				match.service(service, environment, project),
			);
			return match.environment(environment, project) || services.length > 0
				? [{ ...environment, services }]
				: [];
		});
		return match.project(project) || environments.length > 0
			? [{ ...project, environments }]
			: [];
	});

/** Runs its render function only while mounted, so a collapsed project builds none of its rows. */
const Rows = ({ children }: { children: () => ReactNode }) => children();

/** Long lists stay readable: only this many projects are expanded at once. */
const MAX_EXPANDED = 2;

const toggle = (set: Set<string>, id: string, on: boolean) => {
	const next = new Set(set);
	if (on) next.add(id);
	else next.delete(id);
	return next;
};

interface Props {
	projects: TreeProject[];
	assigneeNames: AssigneeNames;
	selection: Selection;
	onSelectionChange: (selection: Selection) => void;
	/** Rows that fail this are shown as context only (greyed, no checkbox). */
	isSelectable?: (assignedTo: string | null, project: TreeProject) => boolean;
	/** Open every project, e.g. while a search or filter narrows the list. */
	expandAll?: boolean;
}

export const ResourceTree = ({
	projects,
	assigneeNames,
	selection,
	onSelectionChange,
	isSelectable = () => true,
	expandAll = false,
}: Props) => {
	const [expanded, setExpanded] = useState<string[]>([]);
	const toggleExpanded = (projectId: string) =>
		setExpanded((open) =>
			open.includes(projectId)
				? open.filter((id) => id !== projectId)
				: [...open, projectId].slice(-MAX_EXPANDED),
		);

	// Ticking a parent ticks or unticks its selectable children; children can
	// still be changed one by one afterwards.
	const setEnvironment = (
		next: Selection,
		project: TreeProject,
		environment: TreeEnvironment,
		on: boolean,
	) => {
		if (isSelectable(environment.assignedTo, project)) {
			next.environments = toggle(
				next.environments,
				environment.environmentId,
				on,
			);
		}
		for (const service of environment.services) {
			if (isSelectable(service.assignedTo ?? null, project)) {
				next.services = toggle(next.services, service.id, on);
			}
		}
	};

	const onProject = (project: TreeProject, on: boolean) => {
		const next = { ...selection };
		if (isSelectable(project.assignedTo, project)) {
			next.projects = toggle(next.projects, project.projectId, on);
		}
		for (const environment of project.environments) {
			setEnvironment(next, project, environment, on);
		}
		onSelectionChange(next);
	};

	const onEnvironment = (
		project: TreeProject,
		environment: TreeEnvironment,
		on: boolean,
	) => {
		const next = { ...selection };
		setEnvironment(next, project, environment, on);
		onSelectionChange(next);
	};

	const onService = (service: TreeService, on: boolean) => {
		onSelectionChange({
			...selection,
			services: toggle(selection.services, service.id, on),
		});
	};

	const assignee = (assignedTo: string | null | undefined) => (
		<Assignee
			name={assignedTo ? assigneeLabel(assignedTo, assigneeNames) : null}
		/>
	);

	return (
		<div className="flex flex-col overflow-hidden rounded-lg border">
			{projects.map((project) => {
				const defaultEnvironment =
					project.environments.find((env) => env.isDefault) ??
					project.environments[0];
				const projectSelectable = isSelectable(project.assignedTo, project);
				const isExpanded = expandAll || expanded.includes(project.projectId);
				const serviceCount = project.environments.reduce(
					(total, environment) => total + environment.services.length,
					0,
				);
				return (
					<div key={project.projectId} className="border-b last:border-b-0">
						<div
							className={cn(
								"flex h-14 items-center gap-3 px-3 hover:bg-muted",
								!projectSelectable && "opacity-50",
							)}
						>
							{expandAll ? (
								<span className="size-6 shrink-0" />
							) : (
								<Button
									variant="ghost"
									size="icon"
									className="size-6 shrink-0 text-muted-foreground"
									aria-label={isExpanded ? "Collapse" : "Expand"}
									onClick={() => toggleExpanded(project.projectId)}
								>
									<ChevronRight
										className={cn(
											"size-4 transition-transform",
											isExpanded && "rotate-90",
										)}
									/>
								</Button>
							)}
							<Checkbox
								checked={selection.projects.has(project.projectId)}
								disabled={!projectSelectable}
								onCheckedChange={(checked) => onProject(project, !!checked)}
							/>
							<span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent text-xs font-semibold uppercase ring-1 ring-input ring-inset">
								{project.name.charAt(0)}
							</span>
							<div className="flex min-w-0 flex-1 flex-col">
								<Link
									to="/project/$projectId"
									params={{ projectId: project.projectId }}
									search={{ environmentId: defaultEnvironment?.environmentId }}
									className="truncate text-sm font-medium hover:underline"
								>
									{project.name}
								</Link>
								<span className="truncate text-xs text-muted-foreground">
									{pluralize(project.environments.length, "environment")} ·{" "}
									{pluralize(serviceCount, "service")}
								</span>
							</div>
							{assignee(project.assignedTo)}
							<span className="flex w-9 shrink-0 justify-end">
								<ProjectAccessDialog
									projectId={project.projectId}
									projectName={project.name}
								/>
							</span>
						</div>
						<Collapsible open={isExpanded}>
							<CollapsibleContent>
								<Rows>
									{() =>
										project.environments.map((environment) => {
											const environmentSelectable = isSelectable(
												environment.assignedTo,
												project,
											);
											return (
												<div
													key={environment.environmentId}
													className="border-t"
												>
													<div
														className={cn(
															"flex h-11 items-center gap-3 bg-background/40 pr-3 pl-12 hover:bg-muted",
															!environmentSelectable && "opacity-50",
														)}
													>
														<Checkbox
															checked={selection.environments.has(
																environment.environmentId,
															)}
															disabled={!environmentSelectable}
															onCheckedChange={(checked) =>
																onEnvironment(project, environment, !!checked)
															}
														/>
														<div className="flex min-w-0 flex-1 items-center gap-2">
															<Link
																to="/project/$projectId"
																params={{ projectId: project.projectId }}
																search={{
																	environmentId: environment.environmentId,
																}}
																className="truncate text-sm font-medium hover:underline"
															>
																{environment.name}
															</Link>
															<span className="text-xs text-muted-foreground/70">
																{pluralize(
																	environment.services.length,
																	"service",
																)}
															</span>
														</div>
														{assignee(environment.assignedTo)}
														<span className="w-9 shrink-0" />
													</div>
													{environment.services.map((service) => {
														const serviceSelectable = isSelectable(
															service.assignedTo ?? null,
															project,
														);
														return (
															<div
																key={service.id}
																className={cn(
																	"flex h-11 items-center gap-3 border-t border-border/60 pr-3 pl-[76px] hover:bg-muted",
																	!serviceSelectable && "opacity-50",
																)}
															>
																<Checkbox
																	checked={selection.services.has(service.id)}
																	disabled={!serviceSelectable}
																	onCheckedChange={(checked) =>
																		onService(service, !!checked)
																	}
																/>
																<ServiceBadge
																	service={{ type: service.type }}
																	className="size-6"
																/>
																<div className="flex min-w-0 flex-1 items-center gap-3">
																	<Link
																		to="/project/$projectId"
																		params={{ projectId: project.projectId }}
																		search={{
																			environmentId: environment.environmentId,
																			service: service.id,
																		}}
																		className="truncate text-sm hover:underline"
																	>
																		{service.name}
																	</Link>
																	<ServiceStatus
																		status={service.status}
																		className="text-xs text-muted-foreground"
																	/>
																</div>
																{assignee(service.assignedTo)}
																<span className="w-9 shrink-0" />
															</div>
														);
													})}
												</div>
											);
										})
									}
								</Rows>
							</CollapsibleContent>
						</Collapsible>
					</div>
				);
			})}
		</div>
	);
};

const Assignee = ({ name }: { name: string | null }) =>
	name ? (
		<span className="flex max-w-40 shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
			<span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-blue-600/20 dark:bg-blue-400/20 text-[10px] font-semibold text-blue-600 dark:text-blue-400 uppercase">
				{name.charAt(0)}
			</span>
			<span className="truncate">{name}</span>
		</span>
	) : (
		<span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground/70">
			<span className="size-5 rounded-full border border-dashed border-muted-foreground/30" />
			Unassigned
		</span>
	);
