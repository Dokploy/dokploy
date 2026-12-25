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

export const KillBuild = ({ id, type, children }: Props) => {
	const { mutateAsync, isPending } =
		type === "application"
			? api.application.killBuild.useMutation()
			: type === "kubernetes"
				? api.kubernetes.killBuild.useMutation()
				: api.compose.killBuild.useMutation();

	return (
		<AlertDialog>
			<AlertDialogTrigger asChild>{children}</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>Are you sure to kill the build?</AlertDialogTitle>
					<AlertDialogDescription>
						This will kill the build process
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
								.then(() => {
									toast.success("Build killed successfully");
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
