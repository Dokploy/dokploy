import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { EnterpriseFeatureLocked } from "~/components/proprietary/enterprise-feature-gate";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";
import {
	Form,
	FormControl,
	FormDescription,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Switch } from "~/components/ui/switch";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";

/** Shape returned by project.allForPermissions (admin only). Used for the permissions UI. */
type ProjectForPermissions =
	RouterOutputs["project"]["allForPermissions"][number];
type EnvironmentForPermissions = ProjectForPermissions["environments"][number];

type Environment = EnvironmentForPermissions;

export type Services = {
	appName: string;
	serverId?: string | null;
	name: string;
	type:
		| "mariadb"
		| "application"
		| "postgres"
		| "mysql"
		| "mongo"
		| "redis"
		| "compose"
		| "libsql";
	description?: string | null;
	id: string;
	createdAt: string;
	status?: "idle" | "running" | "done" | "error";
	assignedTo?: string | null;
};

export const extractServices = (data: Environment | undefined) => {
	const applications: Services[] = (data?.applications?.map((item) => ({
		appName: item.appName,
		name: item.name,
		type: "application",
		id: item.applicationId,
		createdAt: item.createdAt,
		status: item.applicationStatus,
		description: item.description,
		serverId: item.serverId,
		assignedTo: item.assignedTo,
	})) ?? []) as Services[];

	const mariadb: Services[] =
		data?.mariadb.map((item) => ({
			appName: item.appName,
			name: item.name,
			type: "mariadb",
			id: item.mariadbId,
			createdAt: item.createdAt,
			status: item.applicationStatus,
			description: item.description,
			serverId: item.serverId,
			assignedTo: item.assignedTo,
		})) || [];

	const postgres: Services[] =
		data?.postgres.map((item) => ({
			appName: item.appName,
			name: item.name,
			type: "postgres",
			id: item.postgresId,
			createdAt: item.createdAt,
			status: item.applicationStatus,
			description: item.description,
			serverId: item.serverId,
			assignedTo: item.assignedTo,
		})) || [];

	const mongo: Services[] =
		data?.mongo.map((item) => ({
			appName: item.appName,
			name: item.name,
			type: "mongo",
			id: item.mongoId,
			createdAt: item.createdAt,
			status: item.applicationStatus,
			description: item.description,
			serverId: item.serverId,
			assignedTo: item.assignedTo,
		})) || [];

	const redis: Services[] =
		data?.redis.map((item) => ({
			appName: item.appName,
			name: item.name,
			type: "redis",
			id: item.redisId,
			createdAt: item.createdAt,
			status: item.applicationStatus,
			description: item.description,
			serverId: item.serverId,
			assignedTo: item.assignedTo,
		})) || [];

	const mysql: Services[] =
		data?.mysql.map((item) => ({
			appName: item.appName,
			name: item.name,
			type: "mysql",
			id: item.mysqlId,
			createdAt: item.createdAt,
			status: item.applicationStatus,
			description: item.description,
			serverId: item.serverId,
			assignedTo: item.assignedTo,
		})) || [];

	const compose: Services[] = (data?.compose?.map((item) => ({
		appName: item.appName,
		name: item.name,
		type: "compose",
		id: item.composeId,
		createdAt: item.createdAt,
		status: item.composeStatus,
		description: item.description,
		serverId: item.serverId,
		assignedTo: item.assignedTo,
	})) ?? []) as Services[];

	const libsql: Services[] =
		data?.libsql?.map((item) => ({
			appName: item.appName,
			name: item.name,
			type: "libsql" as const,
			id: item.libsqlId,
			createdAt: item.createdAt,
			status: item.applicationStatus,
			description: item.description,
			serverId: item.serverId,
			assignedTo: item.assignedTo,
		})) || [];

	applications.push(
		...mysql,
		...redis,
		...mongo,
		...postgres,
		...mariadb,
		...compose,
		...libsql,
	);

	applications.sort((a, b) => {
		return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
	});

	return applications;
};

const addPermissions = z.object({
	accessedProjects: z.array(z.string()).optional(),
	accessedEnvironments: z.array(z.string()).optional(),
	accessedServices: z.array(z.string()).optional(),
	accessedGitProviders: z.array(z.string()).optional(),
	accessedServers: z.array(z.string()).optional(),
	canCreateProjects: z.boolean().optional().default(false),
	canCreateServices: z.boolean().optional().default(false),
	canDeleteProjects: z.boolean().optional().default(false),
	canDeleteServices: z.boolean().optional().default(false),
	canDeleteEnvironments: z.boolean().optional().default(false),
	canAccessToTraefikFiles: z.boolean().optional().default(false),
	canAccessToDocker: z.boolean().optional().default(false),
	canAccessToAPI: z.boolean().optional().default(false),
	canAccessToSSHKeys: z.boolean().optional().default(false),
	canAccessToGitProviders: z.boolean().optional().default(false),
	canCreateEnvironments: z.boolean().optional().default(false),
});

type AddPermissions = z.infer<typeof addPermissions>;

const RESOURCE_PERMISSIONS = [
	{
		label: "Projects",
		create: "canCreateProjects",
		remove: "canDeleteProjects",
	},
	{
		label: "Environments",
		create: "canCreateEnvironments",
		remove: "canDeleteEnvironments",
	},
	{
		label: "Services",
		create: "canCreateServices",
		remove: "canDeleteServices",
	},
] as const;

const ACCESS_PERMISSIONS = [
	{
		name: "canAccessToDocker",
		label: "Docker",
		description: "Containers, images, volumes and networks.",
	},
	{
		name: "canAccessToTraefikFiles",
		label: "Traefik files",
		description: "Read and edit the Traefik configuration.",
	},
	{
		name: "canAccessToAPI",
		label: "API & CLI",
		description: "Create API keys and use the CLI.",
	},
	{
		name: "canAccessToSSHKeys",
		label: "SSH keys",
		description: "Manage the organization's SSH keys.",
	},
	{
		name: "canAccessToGitProviders",
		label: "Git providers",
		description: "Manage GitHub, GitLab, Bitbucket and Gitea connections.",
	},
] as const;

const PERMISSION_TABS = [
	{ id: "capabilities", label: "Capabilities" },
	{ id: "projects", label: "Projects" },
	{ id: "git", label: "Git providers" },
	{ id: "servers", label: "Servers" },
] as const;

type PermissionTab = (typeof PERMISSION_TABS)[number]["id"];

interface Props {
	userId: string;
	role?: string;
}

export const AddUserPermissions = ({ userId, role }: Props) => {
	const isCustomRole = !!role && !["owner", "admin", "member"].includes(role);
	const [isOpen, setIsOpen] = useState(false);
	const [tab, setTab] = useState<PermissionTab>("capabilities");
	const { data: projects } = api.project.allForPermissions.useQuery(undefined, {
		enabled: isOpen,
	});
	const { data: haveValidLicense } =
		api.licenseKey.haveValidLicenseKey.useQuery();

	const { data: gitProviders } = api.gitProvider.allForPermissions.useQuery(
		undefined,
		{
			enabled: isOpen && !!haveValidLicense,
		},
	);

	const { data: servers } = api.server.allForPermissions.useQuery(undefined, {
		enabled: isOpen && !!haveValidLicense,
	});

	const { data, refetch } = api.user.one.useQuery(
		{
			userId,
		},
		{
			enabled: !!userId,
		},
	);

	const { mutateAsync, isError, error, isPending } =
		api.user.assignPermissions.useMutation();

	const form = useForm({
		defaultValues: {
			accessedProjects: [],
			accessedEnvironments: [],
			accessedServices: [],
			accessedGitProviders: [],
			accessedServers: [],
			canDeleteEnvironments: false,
			canCreateProjects: false,
			canCreateServices: false,
			canDeleteProjects: false,
			canDeleteServices: false,
			canAccessToTraefikFiles: false,
			canAccessToDocker: false,
			canAccessToAPI: false,
			canAccessToSSHKeys: false,
			canAccessToGitProviders: false,
			canCreateEnvironments: false,
		},
		resolver: zodResolver(addPermissions),
	});

	useEffect(() => {
		if (data && isOpen) {
			form.reset({
				accessedProjects: data.accessedProjects || [],
				accessedEnvironments: data.accessedEnvironments || [],
				accessedServices: data.accessedServices || [],
				accessedGitProviders: data.accessedGitProviders || [],
				accessedServers: data.accessedServers || [],
				canCreateProjects: data.canCreateProjects,
				canCreateServices: data.canCreateServices,
				canDeleteProjects: data.canDeleteProjects,
				canDeleteServices: data.canDeleteServices,
				canDeleteEnvironments: data.canDeleteEnvironments || false,
				canAccessToTraefikFiles: data.canAccessToTraefikFiles,
				canAccessToDocker: data.canAccessToDocker,
				canAccessToAPI: data.canAccessToAPI,
				canAccessToSSHKeys: data.canAccessToSSHKeys,
				canAccessToGitProviders: data.canAccessToGitProviders,
				canCreateEnvironments: data.canCreateEnvironments,
			});
		}
	}, [form, form.reset, data, isOpen]);

	const selectedProjects = form.watch("accessedProjects");
	const allSelected =
		!!projects?.length &&
		projects.every((p) => selectedProjects?.includes(p.projectId));

	const selectAllProjects = (select: boolean) => {
		const environments = projects?.flatMap((p) => p.environments) ?? [];
		form.setValue(
			"accessedProjects",
			select ? (projects?.map((p) => p.projectId) ?? []) : [],
		);
		form.setValue(
			"accessedEnvironments",
			select ? environments.map((e) => e.environmentId) : [],
		);
		form.setValue(
			"accessedServices",
			select
				? environments.flatMap((e) => extractServices(e).map((s) => s.id))
				: [],
		);
	};

	const onSubmit = async (data: AddPermissions) => {
		await mutateAsync({
			id: userId,
			canCreateServices: data.canCreateServices,
			canCreateProjects: data.canCreateProjects,
			canDeleteServices: data.canDeleteServices,
			canDeleteProjects: data.canDeleteProjects,
			canDeleteEnvironments: data.canDeleteEnvironments,
			canAccessToTraefikFiles: data.canAccessToTraefikFiles,
			accessedProjects: data.accessedProjects || [],
			accessedEnvironments: data.accessedEnvironments || [],
			accessedServices: data.accessedServices || [],
			accessedGitProviders: data.accessedGitProviders || [],
			accessedServers: data.accessedServers || [],
			canAccessToDocker: data.canAccessToDocker,
			canAccessToAPI: data.canAccessToAPI,
			canAccessToSSHKeys: data.canAccessToSSHKeys,
			canAccessToGitProviders: data.canAccessToGitProviders,
			canCreateEnvironments: data.canCreateEnvironments,
		})
			.then(async () => {
				toast.success("Permissions updated");
				refetch();
				setIsOpen(false);
			})
			.catch(() => {
				toast.error("Error updating the permissions");
			});
	};
	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger className="" asChild>
				<DropdownMenuItem
					className="w-full cursor-pointer"
					onSelect={(e) => e.preventDefault()}
				>
					Edit permissions
				</DropdownMenuItem>
			</DialogTrigger>
			<DialogContent className="flex max-h-[85vh] flex-col gap-4 overflow-hidden sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>Permissions</DialogTitle>
					<DialogDescription>
						{data?.user.email
							? `What ${data.user.email} can do and access in this organization.`
							: "What this member can do and access in this organization."}
					</DialogDescription>
				</DialogHeader>
				<nav className="flex gap-1 border-b">
					{PERMISSION_TABS.map((t) => (
						<button
							key={t.id}
							type="button"
							onClick={() => setTab(t.id)}
							className={cn(
								"-mb-px border-b border-transparent px-3 pb-2 text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground",
								tab === t.id && "border-foreground text-foreground",
							)}
						>
							{t.label}
						</button>
					))}
				</nav>
				{isError && (
					<p className="rounded-md border border-red-500/25 bg-red-500/10 px-3 py-2 text-sm text-red-400">
						{error?.message}
					</p>
				)}

				<Form {...form}>
					<form
						id="hook-form-add-permissions"
						onSubmit={form.handleSubmit(onSubmit)}
						className="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto px-1"
					>
						{isCustomRole && (
							<div className="md:col-span-2 rounded-lg border p-3 bg-muted/50 text-sm text-muted-foreground">
								This user has a custom role assigned. Capabilities are defined
								by the role. You can still manage which projects, environments,
								and services they can access below.
							</div>
						)}
						{tab === "capabilities" &&
							(isCustomRole ? (
								<p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
									This user has a custom role, so its capabilities come from the
									role. You can still choose which projects, environments and
									services they can access.
								</p>
							) : (
								<div className="flex flex-col gap-6">
									<div className="flex flex-col gap-2">
										<span className="text-sm font-medium">Resources</span>
										<div className="overflow-hidden rounded-lg border">
											<div className="grid grid-cols-[1fr_72px_72px] border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
												<span />
												<span className="text-center">Create</span>
												<span className="text-center">Delete</span>
											</div>
											{RESOURCE_PERMISSIONS.map((row) => (
												<div
													key={row.label}
													className="grid grid-cols-[1fr_72px_72px] items-center border-b px-4 py-2.5 text-sm last:border-b-0"
												>
													<span>{row.label}</span>
													{[row.create, row.remove].map((name) => (
														<FormField
															key={name}
															control={form.control}
															name={name}
															render={({ field }) => (
																<div className="flex justify-center">
																	<Checkbox
																		aria-label={`${name === row.create ? "Create" : "Delete"} ${row.label.toLowerCase()}`}
																		checked={!!field.value}
																		onCheckedChange={(checked) =>
																			field.onChange(!!checked)
																		}
																	/>
																</div>
															)}
														/>
													))}
												</div>
											))}
										</div>
									</div>
									<div className="flex flex-col gap-2">
										<span className="text-sm font-medium">Access</span>
										<div className="divide-y rounded-lg border">
											{ACCESS_PERMISSIONS.map((item) => (
												<FormField
													key={item.name}
													control={form.control}
													name={item.name}
													render={({ field }) => (
														<FormItem className="flex flex-row items-center justify-between gap-4 space-y-0 px-4 py-2.5">
															<div className="flex flex-col gap-0.5">
																<FormLabel className="cursor-pointer">
																	{item.label}
																</FormLabel>
																<FormDescription className="text-xs">
																	{item.description}
																</FormDescription>
															</div>
															<FormControl>
																<Switch
																	checked={!!field.value}
																	onCheckedChange={field.onChange}
																/>
															</FormControl>
														</FormItem>
													)}
												/>
											))}
										</div>
									</div>
								</div>
							))}
						{tab === "projects" && (
							<FormField
								control={form.control}
								name="accessedProjects"
								render={() => (
									<FormItem className="md:col-span-2">
										<div className="flex items-center justify-between gap-4">
											<FormDescription>
												Pick the projects, environments and services this member
												can see.
											</FormDescription>
											{!!projects?.length && (
												<label
													htmlFor="select-all-projects"
													className="flex shrink-0 cursor-pointer items-center gap-2 text-sm"
												>
													<Checkbox
														id="select-all-projects"
														checked={
															allSelected
																? true
																: (selectedProjects?.length ?? 0) > 0
																	? "indeterminate"
																	: false
														}
														onCheckedChange={(checked) =>
															selectAllProjects(checked === true)
														}
													/>
													Select all
												</label>
											)}
										</div>
										{projects?.length === 0 && (
											<p className="text-sm text-muted-foreground">
												No projects found
											</p>
										)}
										<div className="grid md:grid-cols-1 gap-4">
											{projects?.map((project, projectIndex) => {
												return (
													<FormField
														key={`project-${projectIndex}`}
														control={form.control}
														name="accessedProjects"
														render={({ field }) => {
															return (
																<FormItem
																	key={project.projectId}
																	className="flex flex-col items-start rounded-lg p-4 border"
																>
																	{/* Project Header */}
																	<div className="flex flex-row gap-4 items-center w-full">
																		<FormControl>
																			<Checkbox
																				checked={field.value?.includes(
																					project.projectId,
																				)}
																				onCheckedChange={(checked) => {
																					if (checked) {
																						// Add the project
																						field.onChange([
																							...(field.value || []),
																							project.projectId,
																						]);
																					} else {
																						// Remove the project
																						field.onChange(
																							field.value?.filter(
																								(value) =>
																									value !== project.projectId,
																							),
																						);

																						// Also remove all environments and services from this project
																						const currentEnvs =
																							form.getValues(
																								"accessedEnvironments",
																							) || [];
																						const currentServices =
																							form.getValues(
																								"accessedServices",
																							) || [];

																						// Get all environment IDs from this project
																						const projectEnvIds =
																							project.environments.map(
																								(env) => env.environmentId,
																							);

																						// Get all service IDs from this project
																						const projectServiceIds =
																							project.environments.flatMap(
																								(env) =>
																									extractServices(env).map(
																										(service) => service.id,
																									),
																							);

																						// Remove environments and services from this project
																						form.setValue(
																							"accessedEnvironments",
																							currentEnvs.filter(
																								(envId) =>
																									!projectEnvIds.includes(
																										envId,
																									),
																							),
																						);
																						form.setValue(
																							"accessedServices",
																							currentServices.filter(
																								(serviceId) =>
																									!projectServiceIds.includes(
																										serviceId,
																									),
																							),
																						);
																					}
																				}}
																			/>
																		</FormControl>
																		<FormLabel className="text-base font-semibold text-primary">
																			{project.name}
																		</FormLabel>
																	</div>

																	{/* Environments */}
																	<div className="ml-6 w-full space-y-3">
																		{project.environments.length === 0 && (
																			<p className="text-sm text-muted-foreground">
																				No environments found
																			</p>
																		)}
																		{project.environments.map(
																			(environment, envIndex) => {
																				const services =
																					extractServices(environment);
																				return (
																					<div
																						key={`env-${envIndex}`}
																						className="border-l-2 border-muted pl-4"
																					>
																						{/* Environment Header with Checkbox */}
																						<FormField
																							key={`env-${envIndex}`}
																							control={form.control}
																							name="accessedEnvironments"
																							render={({ field: envField }) => (
																								<FormItem className="flex flex-row items-center space-x-3 space-y-0 mb-2">
																									<FormControl>
																										<Checkbox
																											checked={envField.value?.includes(
																												environment.environmentId,
																											)}
																											onCheckedChange={(
																												checked,
																											) => {
																												if (checked) {
																													// Add the environment
																													envField.onChange([
																														...(envField.value ||
																															[]),
																														environment.environmentId,
																													]);

																													// Auto-select the project if not already selected
																													const currentProjects =
																														form.getValues(
																															"accessedProjects",
																														) || [];
																													if (
																														!currentProjects.includes(
																															project.projectId,
																														)
																													) {
																														form.setValue(
																															"accessedProjects",
																															[
																																...currentProjects,
																																project.projectId,
																															],
																														);
																													}
																												} else {
																													// Remove the environment
																													envField.onChange(
																														envField.value?.filter(
																															(value) =>
																																value !==
																																environment.environmentId,
																														),
																													);

																													// Also remove all services from this environment
																													const currentServices =
																														form.getValues(
																															"accessedServices",
																														) || [];
																													const environmentServiceIds =
																														services.map(
																															(service) =>
																																service.id,
																														);

																													form.setValue(
																														"accessedServices",
																														currentServices.filter(
																															(serviceId) =>
																																!environmentServiceIds.includes(
																																	serviceId,
																																),
																														),
																													);
																												}
																											}}
																										/>
																									</FormControl>
																									<div className="flex items-center gap-2">
																										<div className="w-2 h-2 bg-blue-500 rounded-full" />
																										<FormLabel className="text-sm font-medium text-foreground cursor-pointer">
																											{environment.name}
																										</FormLabel>
																										<span className="text-xs text-muted-foreground">
																											({services.length}{" "}
																											services)
																										</span>
																									</div>
																								</FormItem>
																							)}
																						/>

																						{/* Services */}
																						<div className="ml-4 space-y-2">
																							{services.length === 0 && (
																								<p className="text-xs text-muted-foreground">
																									No services found
																								</p>
																							)}
																							{services.map(
																								(service, serviceIndex) => (
																									<FormField
																										key={`service-${serviceIndex}`}
																										control={form.control}
																										name="accessedServices"
																										render={({
																											field: serviceField,
																										}) => {
																											return (
																												<FormItem
																													key={service.id}
																													className="flex flex-row items-center space-x-3 space-y-0"
																												>
																													<FormControl>
																														<Checkbox
																															checked={serviceField.value?.includes(
																																service.id,
																															)}
																															onCheckedChange={(
																																checked,
																															) => {
																																if (checked) {
																																	// Add the service
																																	serviceField.onChange(
																																		[
																																			...(serviceField.value ||
																																				[]),
																																			service.id,
																																		],
																																	);

																																	// Auto-select the environment if not already selected
																																	const currentEnvs =
																																		form.getValues(
																																			"accessedEnvironments",
																																		) || [];
																																	if (
																																		!currentEnvs.includes(
																																			environment.environmentId,
																																		)
																																	) {
																																		form.setValue(
																																			"accessedEnvironments",
																																			[
																																				...currentEnvs,
																																				environment.environmentId,
																																			],
																																		);
																																	}

																																	// Auto-select the project if not already selected
																																	const currentProjects =
																																		form.getValues(
																																			"accessedProjects",
																																		) || [];
																																	if (
																																		!currentProjects.includes(
																																			project.projectId,
																																		)
																																	) {
																																		form.setValue(
																																			"accessedProjects",
																																			[
																																				...currentProjects,
																																				project.projectId,
																																			],
																																		);
																																	}
																																} else {
																																	// Remove the service
																																	serviceField.onChange(
																																		serviceField.value?.filter(
																																			(value) =>
																																				value !==
																																				service.id,
																																		),
																																	);
																																}
																															}}
																														/>
																													</FormControl>
																													<div className="flex items-center gap-2">
																														<div
																															className={`w-1.5 h-1.5 rounded-full ${
																																service.type ===
																																"application"
																																	? "bg-green-500"
																																	: service.type ===
																																			"compose"
																																		? "bg-purple-500"
																																		: "bg-orange-500"
																															}`}
																														/>
																														<FormLabel className="text-sm text-muted-foreground cursor-pointer">
																															{service.name}
																														</FormLabel>
																														<span className="text-xs text-muted-foreground/70 capitalize">
																															({service.type})
																														</span>
																													</div>
																												</FormItem>
																											);
																										}}
																									/>
																								),
																							)}
																						</div>
																					</div>
																				);
																			},
																		)}
																	</div>
																</FormItem>
															);
														}}
													/>
												);
											})}
										</div>

										<FormMessage />
									</FormItem>
								)}
							/>
						)}
						{tab === "git" &&
							(haveValidLicense ? (
								<FormField
									control={form.control}
									name="accessedGitProviders"
									render={() => (
										<FormItem className="md:col-span-2">
											<FormDescription>
												Pick the Git providers this member can deploy from.
											</FormDescription>
											{gitProviders?.length === 0 && (
												<p className="text-sm text-muted-foreground">
													No git providers found
												</p>
											)}
											<div className="grid md:grid-cols-1 gap-2">
												{gitProviders?.map((provider) => (
													<FormField
														key={provider.gitProviderId}
														control={form.control}
														name="accessedGitProviders"
														render={({ field }) => (
															<FormItem className="flex flex-row items-center space-x-3 space-y-0 rounded-lg border p-3">
																<FormControl>
																	<Checkbox
																		checked={field.value?.includes(
																			provider.gitProviderId,
																		)}
																		onCheckedChange={(checked) => {
																			if (checked) {
																				field.onChange([
																					...(field.value || []),
																					provider.gitProviderId,
																				]);
																			} else {
																				field.onChange(
																					field.value?.filter(
																						(v) => v !== provider.gitProviderId,
																					),
																				);
																			}
																		}}
																	/>
																</FormControl>
																<div className="flex items-center gap-2">
																	<FormLabel className="text-sm cursor-pointer">
																		{provider.name}
																	</FormLabel>
																	<span className="text-xs text-muted-foreground capitalize">
																		({provider.providerType})
																	</span>
																</div>
															</FormItem>
														)}
													/>
												))}
											</div>
											<FormMessage />
										</FormItem>
									)}
								/>
							) : (
								<div className="md:col-span-2">
									<EnterpriseFeatureLocked
										compact
										title="Git Provider Assignment"
										description="Assign specific Git Providers to users with an Enterprise license."
									/>
								</div>
							))}
						{tab === "servers" &&
							(haveValidLicense ? (
								<FormField
									control={form.control}
									name="accessedServers"
									render={() => (
										<FormItem className="md:col-span-2">
											<FormDescription>
												Pick the servers this member can deploy to.
											</FormDescription>
											{servers?.length === 0 && (
												<p className="text-sm text-muted-foreground">
													No servers found
												</p>
											)}
											<div className="grid md:grid-cols-1 gap-2">
												{servers?.map((s) => (
													<FormField
														key={s.serverId}
														control={form.control}
														name="accessedServers"
														render={({ field }) => (
															<FormItem className="flex flex-row items-center space-x-3 space-y-0 rounded-lg border p-3">
																<FormControl>
																	<Checkbox
																		checked={field.value?.includes(s.serverId)}
																		onCheckedChange={(checked) => {
																			if (checked) {
																				field.onChange([
																					...(field.value || []),
																					s.serverId,
																				]);
																			} else {
																				field.onChange(
																					field.value?.filter(
																						(v) => v !== s.serverId,
																					),
																				);
																			}
																		}}
																	/>
																</FormControl>
																<div className="flex items-center gap-2">
																	<FormLabel className="text-sm cursor-pointer">
																		{s.name}
																	</FormLabel>
																	<span className="text-xs text-muted-foreground">
																		({s.ipAddress})
																	</span>
																	<span className="text-xs text-muted-foreground capitalize">
																		{s.serverType}
																	</span>
																</div>
															</FormItem>
														)}
													/>
												))}
											</div>
											<FormMessage />
										</FormItem>
									)}
								/>
							) : (
								<div className="md:col-span-2">
									<EnterpriseFeatureLocked
										compact
										title="Server Assignment"
										description="Assign specific Servers to users with an Enterprise license."
									/>
								</div>
							))}
					</form>
				</Form>
				<DialogFooter className="border-t pt-4">
					<Button variant="ghost" size="sm" onClick={() => setIsOpen(false)}>
						Cancel
					</Button>
					<Button
						size="sm"
						isLoading={isPending}
						form="hook-form-add-permissions"
						type="submit"
					>
						Save permissions
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
