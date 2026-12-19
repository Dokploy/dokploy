import { AlertTriangle, TrashIcon } from "lucide-react";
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

interface Props {
	projectId: string;
	hasServices: boolean;
}

export const DeleteProject = ({ projectId, hasServices }: Props) => {
	const utils = api.useUtils();
	const { mutateAsync } = api.project.remove.useMutation();

	const onDelete = async () => {
		await mutateAsync({ projectId })
			.then(() => toast.success("Project deleted successfully"))
			.catch(() => toast.error("Error deleting this project"))
			.finally(() => utils.project.all.invalidate());
	};

	return (
		<AlertDialog>
			<AlertDialogTrigger asChild>
				<DropdownMenuItem
					className="cursor-pointer gap-3 text-destructive focus:text-destructive"
					onSelect={(e) => e.preventDefault()}
				>
					<TrashIcon className="size-4" />
					Delete
				</DropdownMenuItem>
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>Delete this project?</AlertDialogTitle>
					{hasServices ? (
						<div className="flex items-center gap-3 border border-yellow-600/30 dark:border-yellow-500/30 bg-yellow-600/10 dark:bg-yellow-500/10 p-3 text-sm text-yellow-600 dark:text-yellow-500 rounded-lg">
							<AlertTriangle className="size-4 flex-none" />
							This project still has services. Delete them first.
						</div>
					) : (
						<AlertDialogDescription>
							This action cannot be undone.
						</AlertDialogDescription>
					)}
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AlertDialogAction disabled={hasServices} onClick={onDelete}>
						Delete
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
};
