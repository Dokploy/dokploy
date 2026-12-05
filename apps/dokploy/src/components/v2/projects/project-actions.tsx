import { MoreHorizontalIcon } from "lucide-react";
import { ExportProject } from "~/components/dashboard/project/export-import/export-project";
import { HandleProject } from "~/components/dashboard/projects/handle-project";
import { ProjectEnvironment } from "~/components/dashboard/projects/project-environment";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { api } from "~/utils/api";
import { DeleteProject } from "./delete-project";
import type { Project } from "./project-services";

interface Props {
	project: Project;
	hasServices: boolean;
}

export const ProjectActions = ({ project, hasServices }: Props) => {
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canTransfer = auth?.role === "owner" || auth?.role === "admin";

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label={`Actions for ${project.name}`}
					className="relative z-10 -my-1.5 size-8 text-v2-muted hover:text-v2-text"
				>
					<MoreHorizontalIcon className="size-4" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-48">
				<ProjectEnvironment projectId={project.projectId} />
				<HandleProject projectId={project.projectId} />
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
