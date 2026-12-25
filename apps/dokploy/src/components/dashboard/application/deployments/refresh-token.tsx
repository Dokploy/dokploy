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
export const RefreshToken = ({ id, type, children }: Props) => {
	const { mutateAsync } =
		type === "application"
			? api.application.refreshToken.useMutation()
			: type === "kubernetes"
				? api.kubernetes.refreshToken.useMutation()
				: api.compose.refreshToken.useMutation();
	const utils = api.useUtils();
	return (
		<AlertDialog>
			<AlertDialogTrigger asChild>{children}</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
					<AlertDialogDescription>
						This action cannot be undone. This will change the refresh token and
						other tokens will be invalidated.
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
									if (type === "application") {
										utils.application.one.invalidate({
											applicationId: id,
										});
									} else if (type === "kubernetes") {
										utils.kubernetes.one.invalidate({ kubernetesId: id });
									} else {
										utils.compose.one.invalidate({
											composeId: id,
										});
									}
									toast.success("Refresh updated");
								})
								.catch(() => {
									toast.error("Error updating the refresh token");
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
