"use client";

import type { ServiceType } from "@dokploy/server/db/schema";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
	Boxes,
	FolderIcon,
	RocketIcon,
	ServerIcon,
	SettingsIcon,
} from "lucide-react";
import React, { useMemo, useState } from "react";
import { StatusDot } from "~/components/dashboard/projects/status-dot";
import { SETTINGS_SECTION_META } from "~/components/dashboard/settings/section-meta";
import { ServiceTypeIcon } from "~/components/shared/service-type-icon";
import {
	CommandDialog,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	CommandSeparator,
} from "~/components/ui/command";
import { SIGN_IN_REQUIREMENT_PATH } from "~/lib/sign-in-requirement";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";

type SearchScope = "all" | "projects" | "services" | "settings";
type ProjectItem = RouterOutputs["project"]["all"][number];
type EnvironmentItem = ProjectItem["environments"][number];

interface FlatServiceItem {
	id: string;
	name: string;
	type: ServiceType;
	status: string | null;
	environmentId: string;
	environmentName: string;
	projectId: string;
	projectName: string;
}

const extractEnvServices = (
	project: ProjectItem,
	env: EnvironmentItem,
): FlatServiceItem[] => {
	const base = {
		environmentId: env.environmentId,
		environmentName: env.name,
		projectId: project.projectId,
		projectName: project.name,
	};
	return [
		...env.applications.map((s) => ({
			...base,
			id: s.applicationId,
			name: s.name,
			type: "application" as const,
			status: s.applicationStatus ?? null,
		})),
		...env.compose.map((s) => ({
			...base,
			id: s.composeId,
			name: s.name,
			type: "compose" as const,
			status: s.composeStatus ?? null,
		})),
		...env.postgres.map((s) => ({
			...base,
			id: s.postgresId,
			name: s.name,
			type: "postgres" as const,
			status: s.applicationStatus ?? null,
		})),
		...env.mysql.map((s) => ({
			...base,
			id: s.mysqlId,
			name: s.name,
			type: "mysql" as const,
			status: s.applicationStatus ?? null,
		})),
		...env.mariadb.map((s) => ({
			...base,
			id: s.mariadbId,
			name: s.name,
			type: "mariadb" as const,
			status: s.applicationStatus ?? null,
		})),
		...env.mongo.map((s) => ({
			...base,
			id: s.mongoId,
			name: s.name,
			type: "mongo" as const,
			status: s.applicationStatus ?? null,
		})),
		...env.redis.map((s) => ({
			...base,
			id: s.redisId,
			name: s.name,
			type: "redis" as const,
			status: s.applicationStatus ?? null,
		})),
		...env.libsql.map((s) => ({
			...base,
			id: s.libsqlId,
			name: s.name,
			type: "libsql" as const,
			status: s.applicationStatus ?? null,
		})),
	];
};

const hasRunningDeployment = (projects?: ProjectItem[]) =>
	projects?.some((project) =>
		project.environments.some((env) =>
			extractEnvServices(project, env).some((s) => s.status === "running"),
		),
	) ?? false;

const SCOPES: { id: SearchScope; label: string }[] = [
	{ id: "all", label: "All" },
	{ id: "projects", label: "Projects" },
	{ id: "services", label: "Services" },
	{ id: "settings", label: "Settings" },
];

const statusLabel = (status?: string | null) => {
	if (status === "done") return "Completed";
	if (status === "running") return "Deploying";
	if (status === "error") return "Failed";
	if (status === "cancelled") return "Cancelled";
	return "Idle";
};

export const SearchCommand = () => {
	const navigate = useNavigate();
	const [open, setOpen] = useState(false);
	const [search, setSearch] = useState("");
	const [scope, setScope] = useState<SearchScope>("all");
	const pathname = useRouterState({ select: (s) => s.location.pathname });
	const { data: session } = api.user.session.useQuery();
	const enabled = !!session && pathname !== SIGN_IN_REQUIREMENT_PATH;
	const { data, refetch } = api.project.all.useQuery(undefined, {
		enabled,
		refetchInterval: (query) =>
			open && hasRunningDeployment(query.state.data) ? 5_000 : false,
	});
	const { data: permissions } = api.user.getPermissions.useQuery(undefined, {
		enabled,
	});
	const { data: auth } = api.user.get.useQuery(undefined, { enabled });
	const { data: isCloud } = api.settings.isCloud.useQuery(undefined, {
		enabled,
	});

	const settingsSections = useMemo(
		() =>
			SETTINGS_SECTION_META.filter(
				(section) =>
					!section.isEnabled ||
					section.isEnabled({
						role: auth?.role,
						isCloud: !!isCloud,
						permissions,
					}),
			),
		[auth?.role, isCloud, permissions],
	);

	const { projectItems, serviceItems, attentionServices } = useMemo(() => {
		const projects: {
			project: NonNullable<typeof data>[number];
			defaultEnv: NonNullable<typeof data>[number]["environments"][number];
			serviceCount: number;
			failedCount: number;
			deployingCount: number;
			tagNames: string;
		}[] = [];
		const services: FlatServiceItem[] = [];
		const attention: FlatServiceItem[] = [];

		for (const project of data ?? []) {
			const defaultEnv =
				project.environments.find((env) => env.isDefault) ??
				project.environments[0];
			let serviceCount = 0;
			let failedCount = 0;
			let deployingCount = 0;

			for (const env of project.environments) {
				for (const service of extractEnvServices(project, env)) {
					serviceCount++;
					if (service.status === "error") failedCount++;
					else if (service.status === "running") deployingCount++;

					services.push(service);
					if (service.status === "error" || service.status === "running") {
						attention.push(service);
					}
				}
			}

			if (defaultEnv) {
				projects.push({
					project,
					defaultEnv,
					serviceCount,
					failedCount,
					deployingCount,
					tagNames: project.projectTags.map((pt) => pt.tag.name).join(" "),
				});
			}
		}

		attention.sort((a, b) => {
			if (a.status === "error" && b.status !== "error") return -1;
			if (b.status === "error" && a.status !== "error") return 1;
			return a.name.localeCompare(b.name);
		});

		return {
			projectItems: projects,
			serviceItems: services,
			attentionServices: attention,
		};
	}, [data]);

	const handleOpenChange = (next: boolean) => {
		if (next) {
			setSearch("");
			setScope("all");
		}
		setOpen(next);
	};

	React.useEffect(() => {
		if (open && enabled) {
			void refetch();
		}
	}, [open, enabled, refetch]);

	React.useEffect(() => {
		const down = (e: KeyboardEvent) => {
			if (e.isComposing) return;
			if (
				(e.code === "KeyJ" || e.code === "KeyK") &&
				(e.metaKey || e.ctrlKey)
			) {
				e.preventDefault();
				setOpen((prev) => {
					if (!prev) {
						setSearch("");
						setScope("all");
					}
					return !prev;
				});
			}
		};

		document.addEventListener("keydown", down);
		return () => document.removeEventListener("keydown", down);
	}, []);

	const go = (fn: () => void) => {
		fn();
		setOpen(false);
	};

	const hasQuery = search.trim().length > 0;
	const showProjects = scope === "all" || scope === "projects";
	const showServices = scope === "all" || scope === "services";
	const showSettings = scope === "settings" || (scope === "all" && hasQuery);
	// Avoid mounting hundreds of service items in cmdk before the user types or selects Services.
	const renderFullServiceList =
		showServices && (hasQuery || scope === "services");

	const renderServiceItem = (service: FlatServiceItem, keyPrefix: string) => (
		<CommandItem
			key={`${keyPrefix}-${service.id}`}
			value={`${service.name} ${service.type} ${service.projectName} ${service.environmentName} ${service.id}`}
			onSelect={() =>
				go(() =>
					navigate({
						to: "/project/$projectId",
						params: { projectId: service.projectId },
						search: {
							environmentId: service.environmentId,
							service: service.id,
						},
					}),
				)
			}
		>
			<ServiceTypeIcon
				type={service.type}
				className="size-4 shrink-0 text-muted-foreground"
			/>
			<span className="max-w-[55%] shrink-0 truncate">{service.name}</span>
			<span className="min-w-0 truncate text-xs text-muted-foreground">
				{service.projectName} / {service.environmentName}
			</span>
			{service.status === "error" ? (
				<span className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-xs text-foreground">
					<StatusDot status="error" />
					Failed
				</span>
			) : service.status === "running" ? (
				<span className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-xs text-foreground">
					<StatusDot status="running" />
					Deploying
				</span>
			) : service.status ? (
				<span className="ml-auto inline-flex shrink-0 items-center gap-1.5">
					<StatusDot status={service.status} />
					<span className="sr-only">{statusLabel(service.status)}</span>
				</span>
			) : null}
		</CommandItem>
	);

	return (
		<CommandDialog
			open={open}
			onOpenChange={handleOpenChange}
			className="duration-150 ease-[var(--ease-smooth-out)] data-open:zoom-in-[0.98] data-closed:zoom-out-[0.98]"
		>
			<CommandInput
				placeholder="Search services, projects, tags or settings"
				value={search}
				onValueChange={setSearch}
			/>
			<fieldset
				aria-label="Filter search scope"
				className="m-0 flex flex-wrap items-center gap-1.5 border-0 border-b border-border px-2.5 py-2"
			>
				{SCOPES.map((item) => (
					<button
						key={item.id}
						type="button"
						aria-pressed={scope === item.id}
						onClick={() => setScope(item.id)}
						className={cn(
							"h-6 rounded-md border px-2 text-xs font-medium transition-colors",
							scope === item.id
								? "border-ring bg-secondary text-foreground"
								: "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
						)}
					>
						{item.label}
					</button>
				))}
				<span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
					{projectItems.length} projects · {serviceItems.length} services
				</span>
			</fieldset>

			<CommandList className="max-h-[420px]">
				<CommandEmpty>Nothing found.</CommandEmpty>

				{!hasQuery &&
					showServices &&
					!renderFullServiceList &&
					attentionServices.length > 0 && (
						<>
							<CommandGroup heading="Failed & Deploying">
								{attentionServices
									.slice(0, 8)
									.map((service) => renderServiceItem(service, "attn"))}
							</CommandGroup>
							<CommandSeparator />
						</>
					)}

				{showSettings && (
					<>
						<CommandGroup heading="Settings">
							{settingsSections.map((section) => (
								<CommandItem
									key={section.key}
									value={`${section.label} settings ${section.group}`}
									onSelect={() =>
										go(() =>
											navigate({
												to: "/settings/$section",
												params: { section: section.key },
											}),
										)
									}
								>
									<section.icon className="size-4 shrink-0 text-muted-foreground" />
									{section.label}
									<span className="text-xs text-muted-foreground">
										{section.group}
									</span>
								</CommandItem>
							))}
						</CommandGroup>
						<CommandSeparator />
					</>
				)}

				{renderFullServiceList && (
					<>
						<CommandGroup heading="Services">
							{serviceItems.map((service) => renderServiceItem(service, "svc"))}
						</CommandGroup>
						<CommandSeparator />
					</>
				)}

				{showProjects && (
					<>
						<CommandGroup heading="Projects">
							{projectItems.map(
								({
									project,
									defaultEnv,
									serviceCount,
									failedCount,
									deployingCount,
									tagNames,
								}) => (
									<CommandItem
										key={project.projectId}
										value={`project ${project.name} ${tagNames} ${project.description ?? ""} ${project.projectId}`}
										onSelect={() =>
											go(() =>
												navigate({
													to: "/project/$projectId",
													params: { projectId: project.projectId },
													search: {
														environmentId: defaultEnv.environmentId,
													},
												}),
											)
										}
									>
										<FolderIcon className="size-4 shrink-0 text-muted-foreground" />
										<span className="truncate">{project.name}</span>
										<span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
											{failedCount > 0 ? (
												<>
													<StatusDot status="error" />
													<span className="text-foreground">
														{failedCount} failed
													</span>
												</>
											) : deployingCount > 0 ? (
												<>
													<StatusDot status="running" />
													<span className="text-foreground">Deploying</span>
												</>
											) : (
												<span>{serviceCount} srv</span>
											)}
										</span>
									</CommandItem>
								),
							)}
						</CommandGroup>
						<CommandSeparator />
					</>
				)}

				{scope === "all" && (
					<CommandGroup heading="Go to">
						<CommandItem
							onSelect={() => go(() => navigate({ to: "/projects" }))}
						>
							<FolderIcon className="size-4 shrink-0 text-muted-foreground" />
							Projects
						</CommandItem>
						{(permissions?.service.read ||
							permissions?.domain.read ||
							permissions?.deployment.read ||
							permissions?.backup.read ||
							permissions?.volumeBackup.read) && (
							<CommandItem
								onSelect={() => go(() => navigate({ to: "/services" }))}
							>
								<Boxes className="size-4 shrink-0 text-muted-foreground" />
								Services
							</CommandItem>
						)}
						{permissions?.deployment.read && (
							<CommandItem
								onSelect={() =>
									go(() =>
										navigate({
											to: "/services",
											search: { view: "deployments" },
										}),
									)
								}
							>
								<RocketIcon className="size-4 shrink-0 text-muted-foreground" />
								Deployments
							</CommandItem>
						)}
						{(permissions?.docker.read ||
							permissions?.traefikFiles.read ||
							permissions?.server.read ||
							permissions?.sandbox.read) && (
							<CommandItem
								onSelect={() => go(() => navigate({ to: "/infrastructure" }))}
							>
								<ServerIcon className="size-4 shrink-0 text-muted-foreground" />
								Infrastructure
							</CommandItem>
						)}
						<CommandItem
							onSelect={() =>
								go(() =>
									navigate({
										to: "/settings/$section",
										params: { section: "profile" },
									}),
								)
							}
						>
							<SettingsIcon className="size-4 shrink-0 text-muted-foreground" />
							Settings
						</CommandItem>
					</CommandGroup>
				)}
			</CommandList>
		</CommandDialog>
	);
};
