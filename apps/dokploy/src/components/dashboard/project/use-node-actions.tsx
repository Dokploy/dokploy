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
import type { CanvasService } from "./services";

export const useNodeActions = (environmentId: string) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { runServiceAction } = useServiceActions();
	const [confirm, setConfirm] = useState<{
		service: CanvasService;
		action: "deploy" | "stop";
	} | null>(null);

	const runAction = async (
		service: CanvasService,
		action: "deploy" | "start" | "stop",
	) => {
		await runServiceAction(action, service)
			?.then(() => toast.success(`${service.name}: ${action} requested`))
			.catch((error: Error) => toast.error(error.message));
		await Promise.all([
			utils.environment.one.invalidate({ environmentId }),
			utils[service.type].one.invalidate(),
		]);
	};

	const act = (service: CanvasService, action: "deploy" | "start" | "stop") =>
		action === "start"
			? runAction(service, action)
			: setConfirm({ service, action });

	const dialog = (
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
	);

	return { canDeploy: !!permissions?.deployment.create, act, dialog };
};
