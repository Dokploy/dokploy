import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { ChevronRight, Loader2, PlusIcon, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { EnterpriseFeatureGate } from "~/components/proprietary/enterprise-feature-gate";
import { AlertBlock } from "~/components/shared/alert-block";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	ListToolbar,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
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
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import { api } from "~/utils/api";

/** Labels and descriptions for each resource */
const RESOURCE_META: Record<string, { label: string; description: string }> = {
	project: {
		label: "Projects",
		description: "Manage project creation and deletion",
	},
	service: {
		label: "Services",
		description:
			"Manage services (applications, databases, compose) within projects",
	},
	environment: {
		label: "Environments",
		description: "Manage environment creation, viewing, and deletion",
	},
	docker: {
		label: "Docker",
		description: "Access to Docker containers, images, and volumes management",
	},
	sshKeys: {
		label: "SSH Keys",
		description: "Manage SSH key configurations for servers and repositories",
	},
	gitProviders: {
		label: "Git Providers",
		description: "Access to Git providers (GitHub, GitLab, Bitbucket, Gitea)",
	},
	traefikFiles: {
		label: "Traefik Files",
		description: "Access to the Traefik file system configuration",
	},
	api: {
		label: "API / CLI",
		description: "Access to API keys and CLI usage",
	},
	// Enterprise-only resources
	volume: {
		label: "Volumes",
		description: "Manage persistent volumes and mounts attached to services",
	},
	deployment: {
		label: "Deployments",
		description: "Trigger, view, and cancel service deployments",
	},
	envVars: {
		label: "Service Env Vars",
		description: "View and edit environment variables of services",
	},
	projectEnvVars: {
		label: "Project Shared Env Vars",
		description: "View and edit shared environment variables at project level",
	},
	environmentEnvVars: {
		label: "Environment Shared Env Vars",
		description:
			"View and edit shared environment variables at environment level",
	},
	server: {
		label: "Servers",
		description: "Manage remote servers and nodes",
	},
	registry: {
		label: "Registries",
		description: "Manage Docker image registries",
	},
	certificate: {
		label: "Certificates",
		description: "Manage SSL/TLS certificates",
	},
	backup: {
		label: "Backups",
		description: "Manage database backups and restores",
	},
	volumeBackup: {
		label: "Volume Backups",
		description: "Manage Docker volume backups and restores",
	},
	schedule: {
		label: "Schedules",
		description: "Manage scheduled jobs (commands, deployments, scripts)",
	},
	domain: {
		label: "Domains",
		description: "Manage custom domains assigned to services",
	},
	destination: {
		label: "S3 Destinations",
		description:
			"Manage S3-compatible backup destinations (AWS, Cloudflare R2, etc.)",
	},
	notification: {
		label: "Notifications",
		description:
			"Manage notification providers (Slack, Discord, Telegram, etc.)",
	},
	tag: {
		label: "Tags",
		description: "Manage tags to organize and categorize projects",
	},
	member: {
		label: "Users",
		description: "Manage organization members, invitations, and roles",
	},
	logs: {
		label: "Logs",
		description: "View service and deployment logs",
	},
	monitoring: {
		label: "Monitoring",
		description: "View server and service metrics (CPU, RAM, disk)",
	},
	auditLog: {
		label: "Audit Logs",
		description: "View the audit log of actions performed in the organization",
	},
	vaultProvider: {
		label: "Secrets Providers",
		description:
			"Manage external secret managers (HashiCorp Vault, AWS, Azure, Infisical, Doppler, Scaleway, Phase) and where their secrets can be referenced",
	},
	dnsProvider: {
		label: "DNS Providers",
		description:
			"Manage DNS providers (Cloudflare, AWS Route53) and create, update, or delete their DNS records",
	},
	sandbox: {
		label: "Sandboxes",
		description:
			"Create ephemeral sandbox containers, run commands and manage files inside them",
	},
	telemetryProvider: {
		label: "Logs & Metrics",
		description:
			"Manage the providers (Grafana Loki, Prometheus, Datadog, New Relic, etc.) that container logs and metrics are shipped to",
	},
	ai: {
		label: "AI Settings",
		description:
			"Manage AI providers, models, and use AI features (log analysis, suggestions)",
	},
};

/** Descriptions for each action within a resource */
const ACTION_META: Record<
	string,
	Record<string, { label: string; description: string }>
> = {
	project: {
		create: { label: "Create", description: "Create new projects" },
		delete: {
			label: "Delete",
			description: "Delete projects and all their content",
		},
	},
	service: {
		create: {
			label: "Create",
			description: "Create new services inside projects",
		},
		read: {
			label: "Read",
			description: "View services, logs, and deployments",
		},
		delete: {
			label: "Delete",
			description: "Delete services from projects",
		},
	},
	environment: {
		create: {
			label: "Create",
			description: "Create new environments in projects",
		},
		read: {
			label: "Read",
			description: "View environments and their services",
		},
		delete: {
			label: "Delete",
			description: "Delete environments and their content",
		},
	},
	docker: {
		read: {
			label: "Read",
			description: "View Docker containers, images, networks, and volumes",
		},
	},
	sshKeys: {
		read: {
			label: "Read",
			description: "View SSH key configurations",
		},
		create: {
			label: "Create",
			description: "Create and edit SSH keys",
		},
		delete: {
			label: "Delete",
			description: "Remove SSH keys",
		},
	},
	gitProviders: {
		read: {
			label: "Read",
			description: "View Git provider connections",
		},
		create: {
			label: "Create",
			description: "Create and update Git provider connections",
		},
		delete: {
			label: "Delete",
			description: "Remove Git provider connections",
		},
	},
	traefikFiles: {
		read: {
			label: "Read",
			description: "View Traefik configuration files",
		},
		write: {
			label: "Write",
			description: "Edit and save Traefik configuration files",
		},
	},
	api: {
		read: {
			label: "Read",
			description: "Create and manage API keys for CLI access",
		},
	},
	volume: {
		read: {
			label: "Read",
			description: "View volumes and mounts attached to services",
		},
		create: { label: "Create", description: "Add and edit volumes and mounts" },
		delete: {
			label: "Delete",
			description: "Remove volumes and mounts from services",
		},
	},
	deployment: {
		read: { label: "Read", description: "View deployment history and status" },
		create: {
			label: "Deploy",
			description: "Trigger new deployments manually",
		},
		cancel: { label: "Cancel", description: "Cancel running deployments" },
	},
	envVars: {
		read: { label: "Read", description: "View environment variable values" },
		write: {
			label: "Write",
			description: "Create, update, and delete environment variables",
		},
	},
	projectEnvVars: {
		read: {
			label: "Read",
			description: "View project-level shared environment variables",
		},
		write: {
			label: "Write",
			description: "Edit project-level shared environment variables",
		},
	},
	environmentEnvVars: {
		read: {
			label: "Read",
			description: "View environment-level shared environment variables",
		},
		write: {
			label: "Write",
			description: "Edit environment-level shared environment variables",
		},
	},
	server: {
		read: {
			label: "Read",
			description: "View server list and connection details",
		},
		create: { label: "Create", description: "Add new remote servers" },
		delete: {
			label: "Delete",
			description: "Remove servers from the organization",
		},
		terminal: {
			label: "Terminal",
			description: "Open an SSH root shell on remote servers",
		},
	},
	registry: {
		read: { label: "Read", description: "View configured Docker registries" },
		create: { label: "Create", description: "Add new Docker registries" },
		delete: { label: "Delete", description: "Remove Docker registries" },
	},
	certificate: {
		read: { label: "Read", description: "View SSL/TLS certificates" },
		create: {
			label: "Create",
			description: "Issue and configure new certificates",
		},
		delete: { label: "Delete", description: "Remove certificates" },
	},
	backup: {
		read: { label: "Read", description: "View backup history and status" },
		create: { label: "Create", description: "Trigger manual backups" },
		delete: { label: "Delete", description: "Delete backup files" },
		restore: {
			label: "Restore",
			description: "Restore a database from a backup",
		},
	},
	volumeBackup: {
		read: {
			label: "Read",
			description: "View volume backup history and status",
		},
		create: {
			label: "Create",
			description: "Create and trigger volume backups",
		},
		update: {
			label: "Update",
			description: "Update volume backup configuration",
		},
		delete: { label: "Delete", description: "Delete volume backup files" },
		restore: {
			label: "Restore",
			description: "Restore a Docker volume from a backup",
		},
	},
	schedule: {
		read: {
			label: "Read",
			description: "View scheduled jobs and their history",
		},
		create: { label: "Create", description: "Create and run scheduled jobs" },
		update: {
			label: "Update",
			description: "Update scheduled job configuration",
		},
		delete: { label: "Delete", description: "Delete scheduled jobs" },
	},
	domain: {
		read: { label: "Read", description: "View domains assigned to services" },
		create: { label: "Create", description: "Assign new domains to services" },
		delete: { label: "Delete", description: "Remove domains from services" },
	},
	destination: {
		read: { label: "Read", description: "View S3 backup destinations" },
		create: { label: "Create", description: "Add and edit S3 destinations" },
		delete: { label: "Delete", description: "Remove S3 destinations" },
	},
	notification: {
		read: { label: "Read", description: "View notification providers" },
		create: {
			label: "Create",
			description: "Add and edit notification providers",
		},
		delete: { label: "Delete", description: "Remove notification providers" },
	},
	tag: {
		read: { label: "Read", description: "View tags" },
		create: { label: "Create", description: "Create new tags" },
		update: { label: "Update", description: "Edit existing tags" },
		delete: { label: "Delete", description: "Delete tags" },
	},
	member: {
		read: {
			label: "Read",
			description: "View the list of organization members",
		},
		create: {
			label: "Create",
			description: "Invite new members to the organization",
		},
		update: {
			label: "Update",
			description: "Change member roles and permissions",
		},
		delete: {
			label: "Delete",
			description: "Remove members from the organization",
		},
	},
	logs: {
		read: { label: "Read", description: "View real-time and historical logs" },
	},
	monitoring: {
		read: {
			label: "Read",
			description: "View CPU, RAM, disk, and network metrics",
		},
	},
	auditLog: {
		read: { label: "Read", description: "View the audit log history" },
	},
	vaultProvider: {
		read: {
			label: "Read",
			description: "View providers and secret names for env autocomplete",
		},
		create: {
			label: "Create",
			description: "Connect new secret providers and test their connection",
		},
		update: {
			label: "Update",
			description:
				"Edit provider credentials and project/environment assignments",
		},
		delete: { label: "Delete", description: "Remove secret providers" },
	},
	dnsProvider: {
		read: {
			label: "Read",
			description: "View configured DNS providers and their zones/records",
		},
		create: {
			label: "Create",
			description:
				"Connect new DNS providers, test their connection, and create records",
		},
		update: {
			label: "Update",
			description: "Edit provider credentials and update existing records",
		},
		delete: {
			label: "Delete",
			description: "Remove DNS providers and delete their records",
		},
	},
	sandbox: {
		read: {
			label: "Read",
			description: "View sandboxes, their files and details",
		},
		create: {
			label: "Create",
			description:
				"Create sandboxes, run commands, write files, extend timeouts and kill them",
		},
		delete: {
			label: "Delete",
			description: "Delete sandbox records and their containers",
		},
	},
	telemetryProvider: {
		read: {
			label: "Read",
			description: "View configured logs and metrics providers",
		},
		create: {
			label: "Create",
			description:
				"Add new providers, test their connection and deploy the Vector agent",
		},
		delete: {
			label: "Delete",
			description: "Remove logs and metrics providers",
		},
	},
	ai: {
		read: {
			label: "Read",
			description:
				"View AI providers and use AI features (log analysis, suggestions)",
		},
		create: {
			label: "Create",
			description: "Add new AI provider configurations",
		},
		update: {
			label: "Update",
			description: "Edit AI provider settings and custom providers",
		},
		delete: {
			label: "Delete",
			description: "Remove AI provider configurations",
		},
	},
};

/** Resources that should be hidden from the custom role editor (better-auth internals) */
const HIDDEN_RESOURCES = ["organization", "invitation", "team", "ac"];

/** Predefined role presets with sensible permission defaults */
const ROLE_PRESETS: {
	name: string;
	label: string;
	description: string;
	permissions: Record<string, string[]>;
}[] = [
	{
		name: "viewer",
		label: "Viewer",
		description: "Read-only access across all resources",
		permissions: {
			service: ["read"],
			environment: ["read"],
			docker: ["read"],
			sshKeys: ["read"],
			gitProviders: ["read"],
			traefikFiles: ["read"],
			api: ["read"],
			volume: ["read"],
			deployment: ["read"],
			envVars: ["read"],
			projectEnvVars: ["read"],
			environmentEnvVars: ["read"],
			server: ["read"],
			registry: ["read"],
			certificate: ["read"],
			backup: ["read"],
			volumeBackup: ["read"],
			schedule: ["read"],
			domain: ["read"],
			destination: ["read"],
			notification: ["read"],
			tag: ["read"],
			member: ["read"],
			logs: ["read"],
			monitoring: ["read"],
			auditLog: ["read"],
		},
	},
	{
		name: "developer",
		label: "Developer",
		description: "Deploy services, manage env vars, domains, and view logs",
		permissions: {
			project: ["create"],
			service: ["create", "read"],
			environment: ["create", "read"],
			docker: ["read"],
			gitProviders: ["read"],
			api: ["read"],
			volume: ["read", "create", "delete"],
			deployment: ["read", "create", "cancel"],
			envVars: ["read", "write"],
			projectEnvVars: ["read"],
			environmentEnvVars: ["read"],
			domain: ["read", "create", "delete"],
			schedule: ["read", "create", "update", "delete"],
			logs: ["read"],
			monitoring: ["read"],
		},
	},
	{
		name: "deployer",
		label: "Deployer",
		description: "Trigger and manage deployments only",
		permissions: {
			service: ["read"],
			environment: ["read"],
			deployment: ["read", "create", "cancel"],
			logs: ["read"],
			monitoring: ["read"],
		},
	},
	{
		name: "devops",
		label: "DevOps",
		description:
			"Full infrastructure access: servers, registries, certs, backups, and deployments",
		permissions: {
			project: ["create", "delete"],
			service: ["create", "read", "delete"],
			environment: ["create", "read", "delete"],
			docker: ["read"],
			sshKeys: ["read", "create", "delete"],
			gitProviders: ["read", "create", "delete"],
			traefikFiles: ["read", "write"],
			api: ["read"],
			volume: ["read", "create", "delete"],
			deployment: ["read", "create", "cancel"],
			envVars: ["read", "write"],
			projectEnvVars: ["read", "write"],
			environmentEnvVars: ["read", "write"],
			server: ["read", "create", "delete", "terminal"],
			registry: ["read", "create", "delete"],
			certificate: ["read", "create", "delete"],
			backup: ["read", "create", "delete", "restore"],
			volumeBackup: ["read", "create", "update", "delete", "restore"],
			schedule: ["read", "create", "update", "delete"],
			domain: ["read", "create", "delete"],
			destination: ["read", "create", "delete"],
			notification: ["read", "create", "delete"],
			tag: ["read", "create", "update", "delete"],
			logs: ["read"],
			monitoring: ["read"],
			auditLog: ["read"],
			ai: ["read", "create", "update", "delete"],
		},
	},
];

const createRoleSchema = z.object({
	roleName: z
		.string()
		.min(1, "Role name is required")
		.max(50, "Role name must be 50 characters or less")
		.regex(
			/^[a-zA-Z0-9_-]+$/,
			"Only letters, numbers, hyphens, and underscores allowed",
		),
});

type CreateRoleSchema = z.infer<typeof createRoleSchema>;

export const ManageCustomRoles = () => {
	return (
		<Card className="h-full bg-sidebar p-1.5 sm:p-2.5 rounded-xl max-w-5xl mx-auto w-full">
			<div className="rounded-xl bg-background shadow-md">
				<CardHeader>
					<CardTitle className="text-xl flex flex-row gap-2">
						<ShieldCheck className="size-6 text-muted-foreground self-center" />
						Custom Roles
					</CardTitle>
					<CardDescription>
						Create and manage custom roles with fine-grained permissions
					</CardDescription>
				</CardHeader>
				<CardContent className="px-3 sm:px-6 border-t pt-6">
					<EnterpriseFeatureGate
						lockedProps={{
							title: "Custom Roles",
							description:
								"Custom roles with fine-grained permissions are part of Dokploy Enterprise. Add a valid license to create and assign custom roles.",
						}}
					>
						<CustomRolesContent />
					</EnterpriseFeatureGate>
				</CardContent>
			</div>
		</Card>
	);
};

interface HandleCustomRoleProps {
	roleName?: string;
	initialPermissions?: Record<string, string[]>;
	initialAllowedDomains?: string[];
	initialRequireHttps?: boolean;
	onSuccess: () => void;
}

function HandleCustomRole({
	roleName,
	initialPermissions,
	initialAllowedDomains,
	initialRequireHttps,
	onSuccess,
}: HandleCustomRoleProps) {
	const [open, setOpen] = useState(false);
	const [permissions, setPermissions] = useState<Record<string, string[]>>({});
	const [allowedDomainsText, setAllowedDomainsText] = useState("");
	const [requireHttps, setRequireHttps] = useState(false);
	const [domainsOpen, setDomainsOpen] = useState(false);
	const { data: statements } = api.customRole.getStatements.useQuery();
	const isEdit = !!roleName;

	const form = useForm<CreateRoleSchema>({
		defaultValues: { roleName: "" },
		resolver: zodResolver(createRoleSchema),
	});

	useEffect(() => {
		if (open) {
			setPermissions(initialPermissions ? { ...initialPermissions } : {});
			setAllowedDomainsText((initialAllowedDomains ?? []).join("\n"));
			setRequireHttps(initialRequireHttps ?? false);
			setDomainsOpen(!!initialAllowedDomains?.length);
			form.reset({ roleName: isEdit ? (roleName ?? "") : "" });
		}
	}, [open]);

	const { mutateAsync: createRole, isPending: isCreating } =
		api.customRole.create.useMutation();
	const { mutateAsync: updateRole, isPending: isUpdating } =
		api.customRole.update.useMutation();

	const visibleResources = statements
		? Object.entries(statements).filter(
				([key]) => !HIDDEN_RESOURCES.includes(key),
			)
		: [];

	const togglePermission = (resource: string, action: string) => {
		setPermissions((prev) => {
			const current = prev[resource] || [];
			const has = current.includes(action);
			return {
				...prev,
				[resource]: has
					? current.filter((a) => a !== action)
					: [...current, action],
			};
		});
	};

	const allowedDomains = [
		...new Set(
			allowedDomainsText
				.split("\n")
				.map((d) => d.trim().toLowerCase())
				.filter(Boolean),
		),
	];

	const handleSubmit = async (data: CreateRoleSchema) => {
		const domainRestriction = {
			allowedDomains,
			requireHttps: allowedDomains.length > 0 && requireHttps,
		};
		try {
			if (isEdit) {
				const newName = data.roleName !== roleName ? data.roleName : undefined;
				await updateRole({
					roleName: roleName!,
					newRoleName: newName,
					permissions,
					...domainRestriction,
				});
				toast.success(`Role "${newName ?? roleName}" updated`);
			} else {
				await createRole({
					roleName: data.roleName,
					permissions,
					...domainRestriction,
				});
				toast.success(`Role "${data.roleName}" created`);
			}
			if (!isEdit) {
				setOpen(false);
			}
			onSuccess();
		} catch (error) {
			let message = `Error ${isEdit ? "updating" : "creating"} role`;
			if (error instanceof Error) {
				try {
					const parsed = JSON.parse(error.message);
					if (Array.isArray(parsed) && parsed[0]?.message) {
						message = parsed[0].message;
					} else {
						message = error.message;
					}
				} catch {
					message = error.message;
				}
			}
			toast.error(message);
		}
	};

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				{isEdit ? (
					<Button variant="outline" size="sm" className="h-7 text-xs">
						Edit
					</Button>
				) : (
					<Button size="sm">
						<PlusIcon className="size-4 mr-1" />
						Create Role
					</Button>
				)}
			</DialogTrigger>
			<DialogContent className="flex max-h-[85vh] flex-col gap-4 overflow-hidden sm:max-w-[880px]">
				<DialogHeader>
					<DialogTitle>
						{isEdit ? "Edit Role" : "Create Custom Role"}
					</DialogTitle>
					<DialogDescription>
						{isEdit
							? "Update permissions for this role"
							: "Define a new role with specific permissions"}
					</DialogDescription>
				</DialogHeader>
				<div className="-mx-1 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-1">
					<Form {...form}>
						<form
							id="handle-role-form"
							onSubmit={form.handleSubmit(handleSubmit)}
							className="space-y-4"
						>
							<FormField
								control={form.control}
								name="roleName"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Role name</FormLabel>
										<FormControl>
											<Input
												placeholder="e.g. developer, viewer, deployer"
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</form>
					</Form>
					{!isEdit && (
						<div className="space-y-2">
							<p className="text-sm font-medium">Start from a preset</p>
							<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
								{ROLE_PRESETS.map((preset) => (
									<button
										key={preset.name}
										type="button"
										className="cursor-pointer space-y-1 rounded-lg border border-v2-line-2 p-3 text-left transition-colors hover:border-v2-sep"
										onClick={() => {
											form.setValue("roleName", preset.name);
											setPermissions({ ...preset.permissions });
										}}
									>
										<p className="text-sm font-medium">{preset.label}</p>
										<p className="text-xs text-muted-foreground leading-snug">
											{preset.description}
										</p>
									</button>
								))}
							</div>
						</div>
					)}
					<div className="rounded-lg border border-v2-line-2">
						<button
							type="button"
							className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium"
							onClick={() => setDomainsOpen((v) => !v)}
						>
							<ChevronRight
								className={`size-4 text-muted-foreground transition-transform ${domainsOpen ? "rotate-90" : ""}`}
							/>
							Domain restrictions
							{allowedDomains.length > 0 && (
								<span className="text-xs font-normal text-muted-foreground">
									({allowedDomains.length})
								</span>
							)}
						</button>
						{domainsOpen && (
							<div className="space-y-3 px-4 pb-4">
								<div className="space-y-1">
									<Label htmlFor="allowed-domains">Allowed domains</Label>
									<p className="text-xs text-muted-foreground">
										Members can only use one-level subdomains under these
										wildcards (e.g. <code>*.lab.example.com</code> allows{" "}
										<code>app.lab.example.com</code>). One per line. Leave empty
										for no restriction.
									</p>
								</div>
								<Textarea
									id="allowed-domains"
									placeholder="*.lab.example.com"
									className="font-mono text-sm"
									rows={3}
									value={allowedDomainsText}
									onChange={(e) => setAllowedDomainsText(e.target.value)}
								/>
								<div className="flex items-center justify-between gap-4">
									<div className="space-y-0.5">
										<Label htmlFor="require-https">Require HTTPS</Label>
										<p className="text-xs text-muted-foreground">
											Domains created by these members must have HTTPS enabled.
										</p>
									</div>
									<Switch
										id="require-https"
										checked={allowedDomains.length > 0 && requireHttps}
										disabled={allowedDomains.length === 0}
										onCheckedChange={setRequireHttps}
									/>
								</div>
								{allowedDomains.length > 0 && (
									<p className="text-xs text-muted-foreground">
										Traefik labels inside compose files are not validated. Roles
										with allowed domains cannot write Traefik files, use the
										server terminal or set Traefik labels.
									</p>
								)}
							</div>
						)}
					</div>
					<PermissionEditor
						resources={visibleResources}
						permissions={permissions}
						onToggle={togglePermission}
					/>
				</div>
				<DialogFooter>
					<Button
						isLoading={isEdit ? isUpdating : isCreating}
						form="handle-role-form"
						type="submit"
					>
						{isEdit ? "Save changes" : "Create role"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

const DefaultRoleSection = ({ customRoles }: { customRoles: string[] }) => {
	const utils = api.useUtils();
	const { data: auth } = api.user.get.useQuery();
	const { data: activeOrganization } = api.organization.active.useQuery();
	const { mutateAsync: updateOrganization, isPending: isUpdating } =
		api.organization.update.useMutation();
	const [selectedRole, setSelectedRole] = useState<string>();

	if (auth?.role !== "owner" || !activeOrganization) {
		return null;
	}

	const currentRole = activeOrganization.defaultRole ?? "member";
	const value = selectedRole ?? currentRole;

	const onSave = async () => {
		await updateOrganization({
			organizationId: activeOrganization.id,
			name: activeOrganization.name,
			logo: activeOrganization.logo ?? undefined,
			defaultRole: value,
		})
			.then(() => {
				toast.success("Default role updated");
				utils.organization.active.invalidate();
			})
			.catch((error) => {
				toast.error(
					error instanceof Error
						? error.message
						: "Error updating default role",
				);
			});
	};

	return (
		<div className="flex flex-col justify-between gap-3 rounded-lg border border-v2-line-2 px-[18px] py-4 sm:flex-row sm:items-center">
			<div className="space-y-0.5">
				<p className="text-sm font-medium">Default role for new members</p>
				<p className="text-xs text-muted-foreground">
					Assigned automatically to users joining through SSO and preselected
					when creating invitations.
				</p>
			</div>
			<div className="flex items-center gap-2">
				<Select value={value} onValueChange={setSelectedRole}>
					<SelectTrigger className="w-40">
						<SelectValue placeholder="Select a role" />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="member">Member</SelectItem>
						<SelectItem value="admin">Admin</SelectItem>
						{customRoles.map((role) => (
							<SelectItem key={role} value={role}>
								{role}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<Button
					size="sm"
					isLoading={isUpdating}
					disabled={value === currentRole}
					onClick={onSave}
				>
					Save
				</Button>
			</div>
		</div>
	);
};

const CustomRolesContent = () => {
	const {
		data: customRoles,
		isPending,
		refetch,
	} = api.customRole.all.useQuery();
	const { mutateAsync: deleteRole } = api.customRole.remove.useMutation();

	const handleDelete = async (roleName: string) => {
		try {
			await deleteRole({ roleName });
			toast.success(`Role "${roleName}" deleted`);
			refetch();
		} catch (error) {
			let message = "Error deleting role";
			if (error instanceof Error) {
				try {
					const parsed = JSON.parse(error.message);
					message =
						Array.isArray(parsed) && parsed[0]?.message
							? parsed[0].message
							: error.message;
				} catch {
					message = error.message;
				}
			}
			toast.error(message);
		}
	};

	if (isPending) {
		return <ListLoader />;
	}

	return (
		<div className="space-y-4">
			<DefaultRoleSection
				customRoles={customRoles?.map((role) => role.role) ?? []}
			/>
			{customRoles?.length === 0 ? (
				<EmptyState
					icon={ShieldCheck}
					title="No custom roles yet"
					description="Create a role to define fine-grained access for your team."
					action={<HandleCustomRole onSuccess={refetch} />}
				/>
			) : (
				<>
					<ListToolbar count={customRoles?.length ?? 0} noun="custom role">
						<HandleCustomRole onSuccess={refetch} />
					</ListToolbar>
					<div className="overflow-x-auto rounded-lg border border-v2-line-2">
						<table className="w-full text-left text-[13px]">
							<thead>
								<tr>
									<th className={ROLE_TH}>Role</th>
									<th className={ROLE_TH}>Access</th>
									<th className={ROLE_TH}>Members</th>
									<th className={ROLE_TH} />
								</tr>
							</thead>
							<tbody>
								{customRoles?.map((role) => {
									const enabled = Object.entries(role.permissions).filter(
										([, actions]) => (actions as string[]).length > 0,
									);
									const readOnly = enabled.every(([, actions]) =>
										(actions as string[]).every((a) => a === "read"),
									);
									const labels = enabled.map(
										([resource]) => RESOURCE_META[resource]?.label || resource,
									);
									return (
										<tr
											key={role.role}
											className="transition-colors hover:bg-v2-row [&:last-child>td]:border-b-0"
										>
											<td className={ROLE_TD}>
												<span className="font-medium text-v2-text">
													{role.role}
												</span>
												{role.allowedDomains?.length ? (
													<span className="mt-0.5 block text-xs text-v2-faint">
														{role.allowedDomains.length} allowed domain
														{role.allowedDomains.length === 1 ? "" : "s"}
													</span>
												) : null}
											</td>
											<td className={ROLE_TD}>
												<span className="text-v2-text-2">
													{enabled.length === 0
														? "No access"
														: `${readOnly ? "Read-only" : "Read & write"} · ${enabled.length} resource${enabled.length === 1 ? "" : "s"}`}
												</span>
												{labels.length > 0 && (
													<span
														className="mt-0.5 block max-w-[340px] truncate text-xs text-v2-faint"
														title={labels.join(", ")}
													>
														{labels.slice(0, 3).join(", ")}
														{labels.length > 3 ? ` +${labels.length - 3}` : ""}
													</span>
												)}
											</td>
											<td className={ROLE_TD}>
												{role.memberCount > 0 ? (
													<MembersBadge
														roleName={role.role}
														count={role.memberCount}
													/>
												) : (
													<span className="text-v2-faint">—</span>
												)}
											</td>
											<td className={`${ROLE_TD} w-0 whitespace-nowrap`}>
												<div className="flex items-center justify-end gap-1">
													<HandleCustomRole
														roleName={role.role}
														initialPermissions={role.permissions}
														initialAllowedDomains={role.allowedDomains}
														initialRequireHttps={role.requireHttps}
														onSuccess={refetch}
													/>
													<DialogAction
														title="Delete Role"
														description={
															<div className="space-y-3">
																{role.memberCount > 0 && (
																	<AlertBlock type="error">
																		<strong>
																			{role.memberCount} member
																			{role.memberCount !== 1 ? "s are" : " is"}{" "}
																			currently assigned
																		</strong>{" "}
																		to this role. Reassign them before deleting.
																	</AlertBlock>
																)}
																<span>
																	Are you sure you want to delete the{" "}
																	<strong>"{role.role}"</strong> role? This
																	action cannot be undone.
																</span>
															</div>
														}
														disabled={role.memberCount > 0}
														type="destructive"
														onClick={() => handleDelete(role.role)}
													>
														<Button
															variant="ghost"
															size="sm"
															className="h-7 text-xs text-v2-muted hover:text-v2-err"
														>
															Delete
														</Button>
													</DialogAction>
												</div>
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				</>
			)}
		</div>
	);
};

const ROLE_TH = "v2-label border-b border-v2-line px-[18px] py-3 font-normal";
const ROLE_TD = "border-b border-v2-hover px-[18px] py-3 align-top";

function MembersBadge({
	roleName,
	count,
}: {
	roleName: string;
	count: number;
}) {
	const [open, setOpen] = useState(false);
	const { data: members, isLoading } = api.customRole.membersByRole.useQuery(
		{ roleName },
		{ enabled: open },
	);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<button
					type="button"
					className="text-v2-text-2 underline-offset-4 hover:text-v2-text hover:underline"
				>
					{count} member{count === 1 ? "" : "s"}
				</button>
			</PopoverTrigger>
			<PopoverContent className="w-64 p-2" align="start">
				<p className="text-xs font-medium text-muted-foreground mb-2 px-1">
					Assigned members
				</p>
				{isLoading ? (
					<div className="flex items-center justify-center py-4">
						<Loader2 className="size-4 animate-spin text-muted-foreground" />
					</div>
				) : members && members.length > 0 ? (
					<ul className="space-y-1">
						{members.map((m) => (
							<li
								key={m.id}
								className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50"
							>
								<div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
									{(m.firstName?.[0] || m.email?.[0] || "?").toUpperCase()}
								</div>
								<div className="min-w-0">
									{(m.firstName || m.lastName) && (
										<p className="text-xs font-medium truncate">
											{[m.firstName, m.lastName].filter(Boolean).join(" ")}
										</p>
									)}
									<p className="text-xs text-muted-foreground truncate">
										{m.email}
									</p>
								</div>
							</li>
						))}
					</ul>
				) : (
					<p className="text-xs text-muted-foreground px-1 py-2">
						No members found.
					</p>
				)}
			</PopoverContent>
		</Popover>
	);
}

const MATRIX_ACTIONS = ["read", "create", "update", "delete"];

function PermissionEditor({
	resources,
	permissions,
	onToggle,
}: {
	resources: [string, readonly string[]][];
	permissions: Record<string, string[]>;
	onToggle: (resource: string, action: string) => void;
}) {
	const has = (resource: string, action: string) =>
		permissions[resource]?.includes(action) ?? false;
	return (
		<div className="space-y-2">
			<p className="text-sm font-medium">Permissions</p>
			<div className="rounded-lg border border-v2-line-2">
				<table className="w-full border-separate border-spacing-0 text-left text-[13px]">
					<thead className="sticky top-0 z-10 bg-background [&_th:first-child]:rounded-tl-lg [&_th:last-child]:rounded-tr-lg">
						<tr>
							<th className={`${ROLE_TH} w-full`}>Resource</th>
							{MATRIX_ACTIONS.map((action) => (
								<th key={action} className={`${ROLE_TH} px-2 text-center`}>
									{action}
								</th>
							))}
							<th className={`${ROLE_TH} px-3`}>Other</th>
						</tr>
					</thead>
					<tbody>
						{resources.map(([resource, actions]) => {
							const meta = RESOURCE_META[resource];
							const extra = actions.filter((a) => !MATRIX_ACTIONS.includes(a));
							return (
								<tr
									key={resource}
									className="hover:bg-v2-row [&:last-child>td]:border-b-0"
								>
									<td className="border-b border-v2-hover px-[18px] py-2.5">
										<span className="text-v2-text">
											{meta?.label || resource}
										</span>
										{meta?.description && (
											<span
												className="block max-w-[320px] truncate text-xs text-v2-faint"
												title={meta.description}
											>
												{meta.description}
											</span>
										)}
									</td>
									{MATRIX_ACTIONS.map((action) => (
										<td
											key={action}
											className="border-b border-v2-hover px-2 py-2.5 text-center"
										>
											{actions.includes(action) ? (
												<Checkbox
													aria-label={`${ACTION_META[resource]?.[action]?.label || action} ${meta?.label || resource}`}
													checked={has(resource, action)}
													onCheckedChange={() => onToggle(resource, action)}
												/>
											) : (
												<span className="text-v2-faint">·</span>
											)}
										</td>
									))}
									<td className="border-b border-v2-hover px-3 py-2.5">
										<div className="flex flex-col gap-1.5">
											{extra.map((action) => (
												<label
													key={action}
													htmlFor={`perm-${resource}-${action}`}
													className="flex cursor-pointer items-center gap-2 whitespace-nowrap text-xs text-v2-text-2"
												>
													<Checkbox
														id={`perm-${resource}-${action}`}
														checked={has(resource, action)}
														onCheckedChange={() => onToggle(resource, action)}
													/>
													{ACTION_META[resource]?.[action]?.label || action}
												</label>
											))}
										</div>
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
		</div>
	);
}
