import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";
import type { CanvasService } from "./services";

interface Props {
	service: CanvasService;
	onOpenAll?: () => void;
}

export const ServiceActions = ({ service, onOpenAll }: Props) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { runServiceAction } = useServiceActions();
	const redeployApplication = api.application.redeploy.useMutation();
	const redeployCompose = api.compose.redeploy.useMutation();

	const run = async (
		label: string,
		action: () => Promise<unknown> | undefined,
	) => {
		await action()
			?.then(() => toast.success(`${label} requested`))
			.catch((error: Error) => toast.error(error.message));
		await utils.environment.one.invalidate();
	};

	const redeploy =
		service.type === "application"
			? () => redeployApplication.mutateAsync({ applicationId: service.id })
			: service.type === "compose"
				? () => redeployCompose.mutateAsync({ composeId: service.id })
				: undefined;

	if (!permissions?.deployment.create) {
		return onOpenAll ? (
			<Button
				variant="outline"
				className="h-[38px] w-full border-v2-border-strong"
				onClick={onOpenAll}
			>
				All settings →
			</Button>
		) : null;
	}

	return (
		<div className="flex flex-col gap-2">
			<div className="flex gap-2">
				<DialogAction
					title={`Deploy ${service.name}?`}
					description="This starts a new deployment of the service."
					onClick={() =>
						run("Deploy", () => runServiceAction("deploy", service))
					}
				>
					<Button className="h-[38px] flex-1 font-semibold">Deploy</Button>
				</DialogAction>
				{onOpenAll && (
					<Button
						variant="outline"
						className="h-[38px] flex-1 border-v2-border-strong"
						onClick={onOpenAll}
					>
						All settings →
					</Button>
				)}
			</div>
			<div className="flex flex-wrap gap-1.5">
				{redeploy && (
					<DialogAction
						title={`Redeploy ${service.name}?`}
						description="Rebuilds and restarts the service with its current settings."
						onClick={() => run("Redeploy", redeploy)}
					>
						<Button variant="outline" size="xs">
							Redeploy
						</Button>
					</DialogAction>
				)}
				<Button
					variant="outline"
					size="xs"
					onClick={() => run("Start", () => runServiceAction("start", service))}
				>
					Start
				</Button>
				<DialogAction
					title={`Stop ${service.name}?`}
					description="The service will stop serving traffic until it is started again."
					type="destructive"
					onClick={() => run("Stop", () => runServiceAction("stop", service))}
				>
					<Button variant="outline" size="xs">
						Stop
					</Button>
				</DialogAction>
			</div>
		</div>
	);
};
