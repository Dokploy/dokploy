import { useState } from "react";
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
} from "~/components/ui/alert-dialog";
import { api } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";
import { DeleteServiceDialog } from "./delete-service";
import { type CanvasService, describeResult } from "./services";

export type NodeAction = "deploy" | "start" | "stop" | "delete";

export const useNodeActions = (environmentId: string) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { runServiceAction } = useServiceActions();
	const [confirm, setConfirm] = useState<{
		service: CanvasService;
		action: "deploy" | "stop";
	} | null>(null);

	const [deleting, setDeleting] = useState<CanvasService | null>(null);

	const runAction = async (
		service: CanvasService,
		action: "deploy" | "start" | "stop",
	) => {
		await runServiceAction(action, service)
			?.then(() =>
				toast.success(
					`${service.name}: ${describeResult(action, service.type)}`,
				),
			)
			.catch((error: Error) => toast.error(error.message));
		await Promise.all([
			utils.environment.one.invalidate({ environmentId }),
			utils[service.type].one.invalidate(),
		]);
	};

	const act = (service: CanvasService, action: NodeAction) => {
		if (action === "start") return runAction(service, action);
		if (action === "delete") return setDeleting(service);
		setConfirm({ service, action });
	};

	const dialog = (
		<>
			{deleting && (
				<DeleteServiceDialog
					service={deleting}
					open
					onOpenChange={(open) => !open && setDeleting(null)}
				/>
			)}
			<AlertDialog
				open={!!confirm}
				onOpenChange={(open) => !open && setConfirm(null)}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{confirm?.action === "stop" ? "Stop" : "Deploy"}{" "}
							{confirm?.service.name}?
						</AlertDialogTitle>
						<AlertDialogDescription>
							{confirm?.action === "stop"
								? "The service will stop serving traffic until it is started again."
								: "This starts a new deployment of the service."}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							variant={confirm?.action === "stop" ? "destructive" : "default"}
							onClick={() =>
								confirm && runAction(confirm.service, confirm.action)
							}
						>
							{confirm?.action === "stop" ? "Stop" : "Deploy"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);

	const canDeploy = !!permissions?.deployment.create;
	const canSelect =
		canDeploy ||
		!!permissions?.service.create ||
		!!permissions?.service.delete ||
		!!permissions?.project.create;

	return { canDeploy, canSelect, act, dialog };
};
