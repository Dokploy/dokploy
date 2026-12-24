import { useId } from "react";
import { Checkbox } from "~/components/ui/checkbox";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";

const RESOURCE_CAPABILITIES = [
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

const ACCESS_CAPABILITIES = [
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

type Capability =
	| (typeof RESOURCE_CAPABILITIES)[number]["create" | "remove"]
	| (typeof ACCESS_CAPABILITIES)[number]["name"];

interface Props {
	/** Access capabilities missing here are not shown. */
	value: Partial<Record<Capability, boolean>>;
	onChange: (name: Capability, checked: boolean) => void;
}

export const CapabilityFields = ({ value, onChange }: Props) => {
	const id = useId();

	return (
		<div className="flex flex-col gap-6">
			<div className="flex flex-col gap-2">
				<span className="text-sm font-medium">Resources</span>
				<div className="overflow-hidden rounded-lg border">
					<div className="grid grid-cols-[1fr_72px_72px] border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
						<span />
						<span className="text-center">Create</span>
						<span className="text-center">Delete</span>
					</div>
					{RESOURCE_CAPABILITIES.map((row) => (
						<div
							key={row.label}
							className="grid grid-cols-[1fr_72px_72px] items-center border-b px-4 py-2.5 text-sm last:border-b-0"
						>
							<span>{row.label}</span>
							{[row.create, row.remove].map((name) => (
								<div key={name} className="flex justify-center">
									<Checkbox
										aria-label={`${name === row.create ? "Create" : "Delete"} ${row.label.toLowerCase()}`}
										checked={!!value[name]}
										onCheckedChange={(checked) => onChange(name, !!checked)}
									/>
								</div>
							))}
						</div>
					))}
				</div>
			</div>
			<div className="flex flex-col gap-2">
				<span className="text-sm font-medium">Access</span>
				<div className="divide-y rounded-lg border">
					{ACCESS_CAPABILITIES.map(({ name, label, description }) =>
						name in value ? (
							<div
								key={name}
								className="flex items-center justify-between gap-4 px-4 py-2.5"
							>
								<div className="flex flex-col gap-0.5">
									<Label htmlFor={`${id}-${name}`} className="cursor-pointer">
										{label}
									</Label>
									<p className="text-xs text-muted-foreground">{description}</p>
								</div>
								<Switch
									id={`${id}-${name}`}
									checked={!!value[name]}
									onCheckedChange={(checked) => onChange(name, checked)}
								/>
							</div>
						) : null,
					)}
				</div>
			</div>
		</div>
	);
};
