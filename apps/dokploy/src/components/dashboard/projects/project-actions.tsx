import { MoreVertical } from "lucide-react";
import { type MouseEvent, useState } from "react";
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
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { DeleteProject } from "./delete-project";
import type { ProjectRow } from "./project-services";

const useCanAct = () => {
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	return !!(
		permissions?.projectEnvVars.read ||
		permissions?.project.create ||
		permissions?.project.delete ||
		auth?.role === "owner" ||
		auth?.role === "admin"
	);
};

export const useProjectContextMenu = () => {
	const canAct = useCanAct();
	const [open, setOpen] = useState(false);
	// Outlives `open`, so the menu stays in place while it fades out.
	const [point, setPoint] = useState({ x: 0, y: 0 });

	const onContextMenu = (e: MouseEvent) => {
		// The menu's dialogs are portaled, so right-clicks inside them bubble here through the React tree.
		if (!canAct || !e.currentTarget.contains(e.target as Node)) return;
		e.preventDefault();
		setPoint({ x: e.clientX, y: e.clientY });
		setOpen(true);
	};

	return { onContextMenu, contextMenu: { open, onOpenChange: setOpen, point } };
};

interface Props {
	project: ProjectRow["project"];
	hasServices: boolean;
	contextMenu: ReturnType<typeof useProjectContextMenu>["contextMenu"];
	className?: string;
}

export const ProjectActions = ({
	project,
	hasServices,
	contextMenu,
	className,
}: Props) => {
	const canAct = useCanAct();
	if (!canAct) return null;
	const items = (
		<ProjectMenuItems project={project} hasServices={hasServices} />
	);

	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						variant="outline"
						size="icon"
						aria-label={`Actions for ${project.name}`}
						className={cn(
							"relative z-10 size-7 text-muted-foreground hover:text-foreground",
							className,
						)}
					>
						<MoreVertical className="size-4" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-52">
					{items}
				</DropdownMenuContent>
			</DropdownMenu>
			{/* The items only work inside a dropdown, so right-click opens one anchored to the cursor. */}
			<DropdownMenu
				open={contextMenu.open}
				onOpenChange={contextMenu.onOpenChange}
			>
				<DropdownMenuTrigger asChild>
					<span
						aria-hidden
						className="pointer-events-none fixed size-0"
						style={{ left: contextMenu.point.x, top: contextMenu.point.y }}
					/>
				</DropdownMenuTrigger>
				<DropdownMenuContent
					side="right"
					align="start"
					sideOffset={2}
					className="w-52"
				>
					{items}
				</DropdownMenuContent>
			</DropdownMenu>
		</>
	);
};

const ProjectMenuItems = ({
	project,
	hasServices,
}: Pick<Props, "project" | "hasServices">) => {
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canTransfer = auth?.role === "owner" || auth?.role === "admin";

	return (
		<>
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
		</>
	);
};
