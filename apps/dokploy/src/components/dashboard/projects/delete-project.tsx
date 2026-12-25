import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { toast } from "sonner";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "~/components/ui/alert-dialog";
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";
import { api } from "~/utils/api";
import { countEnvironmentServices, type ProjectRow } from "./project-services";

interface Props {
	project: ProjectRow["project"];
}

export const DeleteProject = ({ project }: Props) => {
	const utils = api.useUtils();
	const { mutateAsync } = api.project.remove.useMutation();
	const pending = project.environments
		.map((env) => ({ ...env, serviceCount: countEnvironmentServices(env) }))
		.filter((env) => env.serviceCount > 0);
	const hasServices = pending.length > 0;

	const onDelete = async () => {
		await mutateAsync({ projectId: project.projectId })
			.then(() => toast.success(`${project.name} deleted`))
			.catch((error: Error) => toast.error(error.message))
			.finally(() => utils.project.all.invalidate());
	};

	return (
		<AlertDialog>
			<AlertDialogTrigger asChild>
				<DropdownMenuItem
					className="cursor-pointer gap-3 text-destructive focus:text-destructive"
					onSelect={(e) => e.preventDefault()}
				>
					Delete
				</DropdownMenuItem>
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>
						{hasServices
							? `${project.name} still has services`
							: `Delete ${project.name}?`}
					</AlertDialogTitle>
					<AlertDialogDescription>
						{hasServices
							? "Delete or move them before deleting the project. Open an environment to select them all at once."
							: "This removes the project, its environments and their variables. It can't be undone."}
					</AlertDialogDescription>
				</AlertDialogHeader>
				{hasServices && (
					<ul className="max-h-60 divide-y divide-border overflow-y-auto rounded-lg border border-border">
						{pending.map((env) => (
							<li key={env.environmentId}>
								<Link
									to="/project/$projectId"
									params={{ projectId: project.projectId }}
									search={{ environmentId: env.environmentId }}
									className="flex items-center gap-3 px-4 py-3 text-sm transition-colors hover:bg-muted"
								>
									<span className="min-w-0 flex-1 truncate font-medium">
										{env.name}
									</span>
									<span className="text-[13px] text-muted-foreground">
										{env.serviceCount}{" "}
										{env.serviceCount === 1 ? "service" : "services"}
									</span>
									<ChevronRight className="size-4 text-muted-foreground" />
								</Link>
							</li>
						))}
					</ul>
				)}
				<AlertDialogFooter>
					<AlertDialogCancel>
						{hasServices ? "Close" : "Cancel"}
					</AlertDialogCancel>
					{!hasServices && (
						<AlertDialogAction variant="destructive" onClick={onDelete}>
							Delete project
						</AlertDialogAction>
					)}
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
};
