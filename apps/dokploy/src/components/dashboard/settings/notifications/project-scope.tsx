import { CheckIcon } from "lucide-react";
import { SwitchRow } from "~/components/dashboard/application/schedules/schedule-fields";
import { Button } from "~/components/ui/button";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "~/components/ui/command";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

interface Props {
	value: string[] | null | undefined;
	onChange: (projectIds: string[] | null) => void;
}

export const ProjectScope = ({ value, onChange }: Props) => {
	const { data: projects } = api.project.all.useQuery();

	const unavailable = projects
		? (value ?? []).filter(
				(id) => !projects.some((project) => project.projectId === id),
			)
		: [];

	const toggle = (projectId: string) => {
		const selected = value ?? [];
		onChange(
			selected.includes(projectId)
				? selected.filter((id) => id !== projectId)
				: [...selected, projectId],
		);
	};

	return (
		<div className="divide-y divide-border rounded-lg border border-border">
			<SwitchRow
				title="Only specific projects"
				description="Limits deploy, build, database and volume backup events. Other events are always sent."
				checked={!!value}
				onCheckedChange={(checked) => onChange(checked ? [] : null)}
			/>
			{value && (
				<Command className="h-auto rounded-t-none bg-transparent">
					<CommandInput placeholder="Search projects..." className="h-9" />
					<CommandList className="max-h-48">
						<CommandEmpty className="py-6 text-center text-sm text-muted-foreground">
							{projects ? "No projects found." : "Loading projects..."}
						</CommandEmpty>
						<CommandGroup>
							{projects?.map((project) => (
								<CommandItem
									key={project.projectId}
									value={project.projectId}
									keywords={[project.name]}
									onSelect={() => toggle(project.projectId)}
									className="cursor-pointer"
								>
									<span className="truncate">{project.name}</span>
									<CheckIcon
										className={cn(
											"ml-auto size-4 shrink-0",
											value.includes(project.projectId)
												? "opacity-100"
												: "opacity-0",
										)}
									/>
								</CommandItem>
							))}
						</CommandGroup>
					</CommandList>
				</Command>
			)}
			{unavailable.length > 0 && (
				<div className="flex items-center justify-between gap-4 px-4 py-2 text-xs text-muted-foreground">
					<span>
						{unavailable.length} selected{" "}
						{unavailable.length === 1 ? "project was" : "projects were"} deleted
						or you can't access {unavailable.length === 1 ? "it" : "them"}.
					</span>
					<Button
						variant="ghost"
						size="xs"
						type="button"
						onClick={() =>
							onChange((value ?? []).filter((id) => !unavailable.includes(id)))
						}
					>
						Remove
					</Button>
				</div>
			)}
		</div>
	);
};
