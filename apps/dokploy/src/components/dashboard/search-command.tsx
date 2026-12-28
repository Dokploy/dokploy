"use client";

import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
	Boxes,
	Database,
	FolderIcon,
	GlobeIcon,
	House,
	RocketIcon,
	ServerIcon,
	User,
} from "lucide-react";
import React from "react";
import { SETTINGS_SECTION_META } from "~/components/dashboard/settings/section-meta";
import {
	extractServices,
	type Services,
} from "~/components/dashboard/settings/users/add-permissions";
import {
	MariadbIcon,
	MongodbIcon,
	MysqlIcon,
	PostgresqlIcon,
	RedisIcon,
} from "~/components/icons/data-tools-icons";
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
import { api } from "~/utils/api";

// Extended Services type to include environmentId and environmentName for search navigation
type SearchServices = Services & {
	environmentId: string;
	environmentName: string;
};

const extractAllServicesFromProject = (project: any): SearchServices[] => {
	const allServices: SearchServices[] = [];

	// Iterate through all environments in the project
	project.environments?.forEach((environment: any) => {
		const environmentServices = extractServices(environment);
		const servicesWithEnvironmentId: SearchServices[] = environmentServices.map(
			(service) => ({
				...service,
				environmentId: environment.environmentId,
				environmentName: environment.name,
			}),
		);
		allServices.push(...servicesWithEnvironmentId);
	});

	return allServices;
};

export const SearchCommand = () => {
	const navigate = useNavigate();
	const [open, setOpen] = React.useState(false);
	const [search, setSearch] = React.useState("");
	const pathname = useRouterState({ select: (s) => s.location.pathname });
	const { data: session } = api.user.session.useQuery();
	const enabled = !!session && pathname !== SIGN_IN_REQUIREMENT_PATH;
	const { data } = api.project.all.useQuery(undefined, { enabled });
	const { data: permissions } = api.user.getPermissions.useQuery(undefined, {
		enabled,
	});
	const { data: auth } = api.user.get.useQuery(undefined, { enabled });
	const { data: isCloud } = api.settings.isCloud.useQuery(undefined, {
		enabled,
	});
	const settingsSections = SETTINGS_SECTION_META.filter(
		(section) =>
			!section.isEnabled ||
			section.isEnabled({ role: auth?.role, isCloud: !!isCloud, permissions }),
	);

	React.useEffect(() => {
		const down = (e: KeyboardEvent) => {
			if (e.code === "KeyJ" && (e.metaKey || e.ctrlKey)) {
				e.preventDefault();
				setOpen((open) => !open);
			}
		};

		document.addEventListener("keydown", down);
		return () => document.removeEventListener("keydown", down);
	}, []);

	React.useEffect(() => {
		if (!open) setSearch("");
	}, [open]);

	const go = (fn: () => void) => {
		fn();
		setOpen(false);
	};

	return (
		<CommandDialog open={open} onOpenChange={setOpen}>
			<CommandInput
				placeholder="Search services, projects or pages"
				value={search}
				onValueChange={setSearch}
			/>
			<CommandList className="max-h-[420px]">
				<CommandEmpty>Nothing found.</CommandEmpty>
				{search.trim() && (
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
				)}
				<CommandGroup heading="Services">
					{data?.map((project) =>
						extractAllServicesFromProject(project).map((service) => {
							const Icon = SERVICE_ICON[service.type] ?? GlobeIcon;
							return (
								<CommandItem
									key={service.id}
									value={`${service.name} ${project.name} ${service.environmentName} ${service.id}`}
									onSelect={() =>
										go(() =>
											navigate({
												to: "/project/$projectId",
												params: { projectId: project.projectId },
												search: {
													environmentId: service.environmentId,
													service: service.id,
												},
											}),
										)
									}
								>
									<Icon className="size-4 shrink-0 text-muted-foreground" />
									<span className="max-w-[65%] shrink-0 truncate">
										{service.name}
									</span>
									<span className="min-w-0 truncate text-xs text-muted-foreground">
										{project.name} / {service.environmentName}
									</span>
									{service.status && (
										<span
											className={cn(
												"ml-auto size-1.5 shrink-0 rounded-full",
												STATUS_DOT[service.status] ?? "bg-muted-foreground/70",
											)}
										/>
									)}
								</CommandItem>
							);
						}),
					)}
				</CommandGroup>
				<CommandSeparator />
				<CommandGroup heading="Projects">
					{data?.map((project) => {
						const environment =
							project.environments.find((env) => env.isDefault) ||
							project.environments[0];
						if (!environment) return null;
						return (
							<CommandItem
								key={project.projectId}
								value={`project ${project.name}`}
								onSelect={() =>
									go(() =>
										navigate({
											to: "/project/$projectId",
											params: { projectId: project.projectId },
											search: { environmentId: environment.environmentId },
										}),
									)
								}
							>
								<FolderIcon className="size-4 shrink-0 text-muted-foreground" />
								<span className="truncate">{project.name}</span>
								<span className="text-xs text-muted-foreground">
									{environment.name}
								</span>
							</CommandItem>
						);
					})}
				</CommandGroup>
				<CommandSeparator />
				<CommandGroup heading="Go to">
					<CommandItem onSelect={() => go(() => navigate({ to: "/home" }))}>
						<House className="size-4 shrink-0 text-muted-foreground" />
						Home
					</CommandItem>
					<CommandItem onSelect={() => go(() => navigate({ to: "/projects" }))}>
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
						<User className="size-4 shrink-0 text-muted-foreground" />
						Profile
					</CommandItem>
				</CommandGroup>
			</CommandList>
		</CommandDialog>
	);
};

const SERVICE_ICON: Record<
	string,
	React.ComponentType<{ className?: string }>
> = {
	application: GlobeIcon,
	compose: Boxes,
	postgres: PostgresqlIcon,
	redis: RedisIcon,
	mariadb: MariadbIcon,
	mongo: MongodbIcon,
	mysql: MysqlIcon,
	libsql: Database,
};

const STATUS_DOT: Record<string, string> = {
	done: "bg-green-600 dark:bg-green-500",
	running: "bg-yellow-600 dark:bg-yellow-500",
	error: "bg-destructive",
	idle: "bg-muted-foreground/70",
};
