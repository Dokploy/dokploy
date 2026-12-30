import { MoreHorizontal } from "lucide-react";
import { ExportProject } from "~/components/dashboard/project/export-import/export-project";
import { HandleProject } from "~/components/dashboard/projects/handle-project";
import { ProjectEnvironment } from "~/components/dashboard/projects/project-environment";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuLabel,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { api } from "~/utils/api";
import { DeleteProject } from "./delete-project";
import type { ProjectRow } from "./projects-home";

interface Props {
	project: ProjectRow["project"];
	hasServices: boolean;
	onOpenChange?: (open: boolean) => void;
}

export const ProjectActions = ({
	project,
	hasServices,
	onOpenChange,
}: Props) => {
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canTransfer = auth?.role === "owner" || auth?.role === "admin";

	if (
		!permissions?.projectEnvVars.read &&
		!permissions?.project.create &&
		!permissions?.project.delete &&
		!canTransfer
	) {
		return null;
	}

	return (
		<DropdownMenu onOpenChange={onOpenChange}>
			<DropdownMenuTrigger asChild>
				<Button
					variant="ghost"
					size="icon"
					aria-label={`Actions for ${project.name}`}
					className="relative z-10 size-7 text-muted-foreground hover:text-foreground"
				>
					<MoreHorizontal className="size-4" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-52">
				<DropdownMenuLabel className="app-label">Actions</DropdownMenuLabel>
				<ProjectEnvironment projectId={project.projectId} />
				{permissions?.project.create && (
					<HandleProject projectId={project.projectId} />
				)}
				{canTransfer && (
					<ExportProject
						projectId={project.projectId}
						environments={project.environments}
					/>
				)}
				{permissions?.project.delete && (
					<DeleteProject
						projectId={project.projectId}
						hasServices={hasServices}
					/>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
};
