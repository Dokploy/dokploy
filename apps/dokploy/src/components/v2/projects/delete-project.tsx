import { TrashIcon } from "lucide-react";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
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
					variant="destructive"
					className="cursor-pointer"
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
						<AlertBlock type="warning">
							This project still has services, delete them first.
						</AlertBlock>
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
