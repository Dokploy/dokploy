import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { Fragment } from "react";
import { DateTooltip } from "~/components/shared/date-tooltip";
import { TagBadge } from "~/components/shared/tag-badge";
import { cn } from "~/lib/utils";
import { ProjectActions } from "./project-actions";
import {
	deploymentStatusLabel,
	type EnrichedProjectRow,
	type ProjectServiceSummary,
	SERVICE_TYPE_LABEL,
} from "./project-utils";
import { StatusDot } from "./status-dot";

export interface ExpandableProjectRow extends EnrichedProjectRow {
	matchedServices: ProjectServiceSummary[];
}

interface Props {
	rows: ExpandableProjectRow[];
	query: string;
	selectedTagIds: string[];
	expandedIds: Set<string>;
	onToggleExpand: (projectId: string) => void;
	onActionsOpenChange?: (projectId: string, open: boolean) => void;
}

const TH =
	"border-b border-border px-3 py-2.5 text-xs font-medium text-muted-foreground whitespace-nowrap";

const underlineMatch = (text: string, query: string) => {
	const term = query.trim();
	if (!term) return text;
	const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const parts = text.split(new RegExp(`(${escaped})`, "gi"));
	return parts.map((part, index) =>
		part.toLowerCase() === term.toLowerCase() ? (
			<span
				key={index}
				className="text-foreground underline decoration-muted-foreground underline-offset-3"
			>
				{part}
			</span>
		) : (
			<Fragment key={index}>{part}</Fragment>
		),
	);
};

const formatEnvironments = (
	environments: ExpandableProjectRow["project"]["environments"],
) => {
	const primary = environments.find((e) => e.isDefault) ?? environments[0];
	if (!primary) return "—";
	const extra = environments.length - 1;
	return extra > 0 ? `${primary.name} +${extra}` : primary.name;
};

export const ProjectsTable = ({
	rows,
	query,
	selectedTagIds,
	expandedIds,
	onToggleExpand,
	onActionsOpenChange,
}: Props) => {
	const term = query.trim();

	return (
		<div className="overflow-x-auto rounded-lg border border-border">
			<table className="w-full border-collapse text-left text-sm">
				<thead className="max-md:hidden">
					<tr>
						<th scope="col" className={`${TH} w-10 pr-0 pl-3`}>
							<span className="sr-only">Expand</span>
						</th>
						<th scope="col" className={TH}>
							Project
						</th>
						<th scope="col" className={`${TH} max-lg:hidden`}>
							Tags
						</th>
						<th scope="col" className={`${TH} max-md:hidden`}>
							Environments
						</th>
						<th scope="col" className={`${TH} text-right max-md:hidden`}>
							Services
						</th>
						<th scope="col" className={`${TH} max-md:hidden`}>
							Status
						</th>
						<th scope="col" className={`${TH} w-12 pr-4 text-right`}>
							<span className="sr-only">Actions</span>
						</th>
					</tr>
				</thead>
				<tbody>
					{rows.map((row) => {
						const {
							project,
							services,
							serviceCount,
							deployments,
							matchedServices,
						} = row;
						const isExpanded = expandedIds.has(project.projectId);
						const detailId = `project-detail-${project.projectId}`;
						const failedServices = services.filter((s) => s.status === "error");
						const firstFailed = failedServices[0];
						const firstMatch = term ? matchedServices[0] : undefined;

						const orderedTags = [...project.projectTags].sort(
							(a, b) =>
								Number(selectedTagIds.includes(b.tag.tagId)) -
								Number(selectedTagIds.includes(a.tag.tagId)),
						);
						const visibleTags = orderedTags.slice(0, 2);
						const extraTags = orderedTags.length - visibleTags.length;

						const envSummary = formatEnvironments(project.environments);
						const singleEnv = project.environments.length === 1;

						return (
							<Fragment key={project.projectId}>
								<tr
									onClick={(e) => {
										// Ignore clicks bubbling through React portals (e.g. dialogs inside ProjectActions).
										if (!e.currentTarget.contains(e.target as Node)) return;
										if (
											(e.target as HTMLElement).closest(
												"a, button, [role='menuitem']",
											)
										) {
											return;
										}
										onToggleExpand(project.projectId);
									}}
									className={cn(
										"cursor-pointer border-b border-border transition-colors last:border-b-0 hover:bg-card",
										isExpanded && "bg-card",
									)}
								>
									<td className="w-10 py-2.5 pr-0 pl-3 align-middle">
										<button
											type="button"
											aria-expanded={isExpanded}
											aria-controls={detailId}
											aria-label={
												isExpanded
													? `Collapse ${project.name}`
													: `Expand ${project.name}`
											}
											onClick={(e) => {
												e.stopPropagation();
												onToggleExpand(project.projectId);
											}}
											className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
										>
											<ChevronDown
												className={cn(
													"size-3.5 transition-transform",
													!isExpanded && "-rotate-90",
												)}
												aria-hidden
											/>
										</button>
									</td>

									<th
										scope="row"
										className="max-w-0 py-2.5 pr-3 pl-2 font-normal align-middle md:w-[40%]"
									>
										<Link
											to="/project/$projectId"
											params={{ projectId: project.projectId }}
											onClick={(e) => e.stopPropagation()}
											className="inline-block max-w-full truncate text-[14px] font-medium text-foreground hover:underline hover:underline-offset-3"
										>
											{underlineMatch(project.name, query)}
										</Link>

										{firstMatch ? (
											<div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
												<Link
													to="/project/$projectId"
													params={{ projectId: project.projectId }}
													search={{
														environmentId: firstMatch.environmentId,
														service: firstMatch.id,
													}}
													onClick={(e) => e.stopPropagation()}
													className="truncate text-foreground hover:underline hover:underline-offset-3"
												>
													{underlineMatch(firstMatch.name, query)}
												</Link>
												<span className="flex-none">
													· {firstMatch.environmentName}
													{matchedServices.length > 1
														? ` · +${matchedServices.length - 1} more`
														: ""}
												</span>
											</div>
										) : !isExpanded && firstFailed ? (
											<div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
												<StatusDot status="error" />
												<Link
													to="/project/$projectId"
													params={{ projectId: project.projectId }}
													search={{
														environmentId: firstFailed.environmentId,
														service: firstFailed.id,
													}}
													onClick={(e) => e.stopPropagation()}
													className="truncate text-foreground hover:underline hover:underline-offset-3"
												>
													{firstFailed.name}
												</Link>
												<span className="flex-none">
													· {firstFailed.environmentName}
													{failedServices.length > 1
														? ` · +${failedServices.length - 1} more failed`
														: ""}
												</span>
											</div>
										) : project.description ? (
											<div className="mt-0.5 truncate text-xs text-muted-foreground">
												{project.description}
											</div>
										) : null}

										<div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums md:hidden">
											<span>
												{serviceCount}{" "}
												{serviceCount === 1 ? "service" : "services"}
											</span>
											<span aria-hidden>·</span>
											<span>{envSummary}</span>
											{deployments.error > 0 ? (
												<>
													<span aria-hidden>·</span>
													<span className="inline-flex items-center gap-1 text-foreground">
														<StatusDot status="error" />
														{deployments.error} failed
													</span>
												</>
											) : deployments.running > 0 ? (
												<>
													<span aria-hidden>·</span>
													<span className="inline-flex items-center gap-1 text-foreground">
														<StatusDot status="running" />
														Deploying
													</span>
												</>
											) : null}
										</div>
									</th>

									<td className="px-3 py-2.5 align-middle whitespace-nowrap max-lg:hidden">
										{visibleTags.length === 0 ? (
											<span className="text-xs text-muted-foreground">—</span>
										) : (
											<div
												className="inline-flex items-center gap-1.5"
												title={orderedTags.map((pt) => pt.tag.name).join(", ")}
											>
												{visibleTags.map((pt) => (
													<TagBadge
														key={pt.tag.tagId}
														name={pt.tag.name}
														color={pt.tag.color}
													/>
												))}
												{extraTags > 0 && (
													<span className="text-xs text-muted-foreground tabular-nums">
														+{extraTags}
													</span>
												)}
											</div>
										)}
									</td>

									<td className="px-3 py-2.5 text-xs text-muted-foreground whitespace-nowrap align-middle max-md:hidden">
										{envSummary}
									</td>

									<td className="px-3 py-2.5 text-right text-xs text-muted-foreground tabular-nums whitespace-nowrap align-middle max-md:hidden">
										{serviceCount}
									</td>

									<td className="px-3 py-2.5 text-xs whitespace-nowrap align-middle max-md:hidden">
										{deployments.error > 0 ? (
											<span className="inline-flex items-center gap-1.5 text-foreground tabular-nums">
												<StatusDot status="error" />
												{deployments.error} failed
											</span>
										) : deployments.running > 0 ? (
											<span className="inline-flex items-center gap-1.5 text-foreground">
												<StatusDot status="running" />
												Deploying
											</span>
										) : (
											<span className="text-muted-foreground">—</span>
										)}
									</td>

									<td className="w-12 py-2.5 pr-4 pl-2 text-right align-middle">
										<ProjectActions
											project={project}
											hasServices={serviceCount > 0}
											onOpenChange={(open) =>
												onActionsOpenChange?.(project.projectId, open)
											}
										/>
									</td>
								</tr>

								{isExpanded && (
									<tr
										id={detailId}
										className="border-b border-border bg-card last:border-b-0"
									>
										<td colSpan={7} className="p-0">
											<div className="flex flex-col gap-3.5 px-4 pt-2 pb-4 md:pr-6 md:pl-13">
												<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
													<DateTooltip
														date={project.createdAt}
														className="text-xs"
													>
														Created
													</DateTooltip>
													{project.projectTags.length > 0 && (
														<div className="flex flex-wrap items-center gap-1.5">
															{project.projectTags.map((pt) => (
																<TagBadge
																	key={pt.tag.tagId}
																	name={pt.tag.name}
																	color={pt.tag.color}
																/>
															))}
														</div>
													)}
												</div>

												{project.environments.map((env) => {
													const envServices = services.filter(
														(s) => s.environmentId === env.environmentId,
													);
													return (
														<div key={env.environmentId}>
															{!singleEnv && (
																<div className="mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground">
																	<Link
																		to="/project/$projectId"
																		params={{ projectId: project.projectId }}
																		search={{
																			environmentId: env.environmentId,
																		}}
																		className="hover:text-foreground hover:underline hover:underline-offset-3"
																	>
																		{env.name}
																	</Link>
																	<span className="font-normal tabular-nums">
																		{envServices.length}
																	</span>
																</div>
															)}
															{envServices.length === 0 ? (
																<div className="border-t border-border px-2 py-2.5 text-xs text-muted-foreground">
																	No services in {env.name}.
																</div>
															) : (
																<div className="flex flex-col">
																	{envServices.map((service) => {
																		const isAnomaly =
																			service.status === "error" ||
																			service.status === "running";
																		return (
																			<Link
																				key={service.id}
																				to="/project/$projectId"
																				params={{
																					projectId: project.projectId,
																				}}
																				search={{
																					environmentId: service.environmentId,
																					service: service.id,
																				}}
																				className="grid min-h-10 grid-cols-[minmax(0,1fr)_96px] items-center gap-4 border-t border-border px-2 transition-colors hover:bg-accent sm:grid-cols-[minmax(0,1fr)_120px_104px]"
																			>
																				<span className="truncate text-[14px] font-medium text-foreground">
																					{underlineMatch(service.name, query)}
																				</span>
																				<span className="hidden text-xs text-muted-foreground sm:block">
																					{SERVICE_TYPE_LABEL[service.type]}
																				</span>
																				<span
																					className={cn(
																						"inline-flex items-center justify-end gap-1.5 text-xs whitespace-nowrap",
																						isAnomaly
																							? "text-foreground"
																							: "text-muted-foreground",
																					)}
																				>
																					{isAnomaly && (
																						<StatusDot
																							status={service.status}
																						/>
																					)}
																					{deploymentStatusLabel(
																						service.status,
																					)}
																				</span>
																			</Link>
																		);
																	})}
																</div>
															)}
														</div>
													);
												})}
											</div>
										</td>
									</tr>
								)}
							</Fragment>
						);
					})}
				</tbody>
			</table>
		</div>
	);
};
