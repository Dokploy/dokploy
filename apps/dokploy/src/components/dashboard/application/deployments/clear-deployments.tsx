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
import { api } from "~/utils/api";

interface Props {
	id: string;
	type: "application" | "compose" | "kubernetes";
	children: React.ReactNode;
}

export const ClearDeployments = ({ id, type, children }: Props) => {
	const utils = api.useUtils();
	const { mutateAsync, isPending } =
		type === "application"
			? api.application.clearDeployments.useMutation()
			: type === "kubernetes"
				? api.kubernetes.clearDeployments.useMutation()
				: api.compose.clearDeployments.useMutation();

	return (
		<AlertDialog>
			<AlertDialogTrigger asChild>{children}</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>
						Are you sure you want to clear old deployments?
					</AlertDialogTitle>
					<AlertDialogDescription>
						This will delete all old deployment records and logs, keeping only
						the active deployment (the most recent successful one).
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AlertDialogAction
						onClick={async () => {
							await mutateAsync({
								applicationId: id || "",
								composeId: id || "",
								kubernetesId: id || "",
							})
								.then(async () => {
									toast.success("Old deployments cleared successfully");
									await utils.deployment.allByType.invalidate({
										id,
										type,
									});
								})
								.catch((err) => {
									toast.error(err.message);
								});
						}}
					>
						Confirm
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
};
