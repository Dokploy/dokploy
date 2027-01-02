import {
	AppWindow,
	Database,
	FileDown,
	Layers,
	LayoutTemplate,
	type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { AddApplication } from "~/components/dashboard/project/add-application";
import { AddCompose } from "~/components/dashboard/project/add-compose";
import { AddDatabase } from "~/components/dashboard/project/add-database";
import { AddImport } from "~/components/dashboard/project/add-import";
import { AddTemplate } from "~/components/dashboard/project/add-template";
import {
	CommandDialog,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "~/components/ui/command";

interface Props {
	environmentId: string;
	projectName?: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

type FormProps = {
	environmentId: string;
	projectName?: string;
	defaultOpen: boolean;
};

const OPTIONS: {
	label: string;
	description: string;
	icon: LucideIcon;
	keywords: string[];
	Form: React.ComponentType<FormProps>;
}[] = [
	{
		label: "Application",
		description: "From a Git repository or a Docker image",
		icon: AppWindow,
		keywords: ["github", "gitlab", "bitbucket", "gitea", "docker", "service"],
		Form: AddApplication,
	},
	{
		label: "Database",
		description: "Postgres, MySQL, MariaDB, Mongo, Redis or libSQL",
		icon: Database,
		keywords: [
			"postgresql",
			"mysql",
			"mariadb",
			"mongodb",
			"redis",
			"libsql",
			"sqlite",
		],
		Form: AddDatabase,
	},
	{
		label: "Compose",
		description: "Several containers from a compose file",
		icon: Layers,
		keywords: ["docker", "stack", "swarm", "yaml"],
		Form: AddCompose,
	},
	{
		label: "Template",
		description: "A ready-made app from the template list",
		icon: LayoutTemplate,
		keywords: ["marketplace", "one-click"],
		Form: AddTemplate,
	},
	{
		label: "Import",
		description: "Paste a compose export from another project",
		icon: FileDown,
		keywords: ["base64", "compose"],
		Form: AddImport,
	},
];

export const CreateServiceDialog = ({
	environmentId,
	projectName,
	open,
	onOpenChange,
}: Props) => {
	const [picked, setPicked] = useState<{ index: number; id: number }>();
	const Form = picked && OPTIONS[picked.index]?.Form;

	return (
		<>
			<CommandDialog
				open={open}
				onOpenChange={onOpenChange}
				title="Create a service"
				description="Pick what to run in this environment"
			>
				<CommandInput placeholder="What do you want to create?" />
				<CommandList className="max-h-[min(420px,60vh)]">
					<CommandEmpty>Nothing found.</CommandEmpty>
					<CommandGroup>
						{OPTIONS.map(
							({ label, description, icon: Icon, keywords }, index) => (
								<CommandItem
									key={label}
									value={label}
									keywords={keywords}
									className="gap-3 py-2.5!"
									onSelect={() => {
										onOpenChange(false);
										setPicked((last) => ({ index, id: (last?.id ?? 0) + 1 }));
									}}
								>
									<span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-input text-muted-foreground group-data-[selected=true]/command-item:text-foreground">
										<Icon className="size-4" />
									</span>
									<span className="flex min-w-0 flex-col">
										<span className="font-medium">{label}</span>
										<span className="truncate text-[13px] text-muted-foreground">
											{description}
										</span>
									</span>
								</CommandItem>
							),
						)}
					</CommandGroup>
				</CommandList>
			</CommandDialog>
			{/* Stays mounted once closed so the closing animation can finish; a new id gives the next pick an empty form. */}
			{Form && (
				<Form
					key={picked.id}
					environmentId={environmentId}
					projectName={projectName}
					defaultOpen
				/>
			)}
		</>
	);
};
