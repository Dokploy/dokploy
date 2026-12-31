import { useNavigate } from "@tanstack/react-router";
import { Check, ChevronsUpDown, LayoutGrid } from "lucide-react";
import { useState } from "react";
import { ProjectAvatar } from "~/components/shared/project-avatar";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	CommandSeparator,
} from "~/components/ui/command";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { api } from "~/utils/api";

export const ProjectSwitcher = ({
	projectId,
	projectName,
}: {
	projectId: string;
	projectName?: string;
}) => {
	const [open, setOpen] = useState(false);
	const navigate = useNavigate();
	const { data: projects } = api.project.all.useQuery(undefined, {
		enabled: open,
	});

	const go = (id: string) => {
		setOpen(false);
		if (id !== projectId) {
			navigate({ to: "/project/$projectId", params: { projectId: id } });
		}
	};

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				aria-label="Switch project"
				className="flex h-[34px] min-w-0 items-center gap-2 rounded-md border border-transparent px-2 text-sm font-semibold hover:border-muted-foreground/30 hover:bg-accent aria-expanded:border-muted-foreground/30 aria-expanded:bg-accent max-sm:hidden"
			>
				<span className="max-w-40 truncate">{projectName}</span>
				<ChevronsUpDown className="size-3.5 flex-none text-muted-foreground" />
			</PopoverTrigger>
			<PopoverContent align="start" className="w-72 p-0">
				<Command>
					<CommandInput placeholder="Find a project…" />
					<CommandList>
						<CommandEmpty>
							{projects ? "No projects match." : "Loading…"}
						</CommandEmpty>
						{projects && (
							<CommandGroup heading="Projects">
								{projects.map((project) => (
									<CommandItem
										key={project.projectId}
										value={`${project.name} ${project.projectId}`}
										onSelect={() => go(project.projectId)}
										className="h-9 gap-2.5"
									>
										<ProjectAvatar
											name={project.name}
											icon={project.icon}
											className="size-5 rounded-[5px] bg-input text-[10px] font-semibold"
										/>
										<span className="flex-1 truncate">{project.name}</span>
										{project.projectId === projectId && (
											<Check className="size-3.5" />
										)}
									</CommandItem>
								))}
							</CommandGroup>
						)}
						<CommandSeparator />
						<CommandGroup>
							<CommandItem
								value="__all-projects"
								onSelect={() => {
									setOpen(false);
									navigate({ to: "/projects" });
								}}
								className="h-9 gap-2.5 text-muted-foreground"
							>
								<LayoutGrid className="size-3.5" />
								All projects
							</CommandItem>
						</CommandGroup>
					</CommandList>
				</Command>
			</PopoverContent>
		</Popover>
	);
};
