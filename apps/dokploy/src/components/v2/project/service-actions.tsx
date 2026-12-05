import { toast } from "sonner";
import { DockerTerminalModal } from "~/components/dashboard/settings/web-server/docker-terminal-modal";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";
import type { CanvasService } from "./services";

interface Props {
	service: CanvasService;
	appName?: string;
	serverId?: string | null;
	composeType?: "stack" | "docker-compose";
	onOpenAll: () => void;
}

export const ServiceActions = ({
	service,
	appName,
	serverId,
	composeType,
	onOpenAll,
}: Props) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { runServiceAction } = useServiceActions();
	const redeployApplication = api.application.redeploy.useMutation();
	const redeployCompose = api.compose.redeploy.useMutation();
	const canDeploy = !!permissions?.deployment.create;

	const run = async (
		label: string,
		action: () => Promise<unknown> | undefined,
	) => {
		await action()
			?.then(() => toast.success(`${service.name}: ${label} requested`))
			.catch((error: Error) => toast.error(error.message));
		await utils.environment.one.invalidate();
	};

	const redeploy = () =>
		service.type === "application"
			? redeployApplication.mutateAsync({ applicationId: service.id })
			: redeployCompose.mutateAsync({ composeId: service.id });

	return (
		<div className="flex flex-col gap-2">
			<div className="flex gap-2">
				{canDeploy && (
					<Button
						className="h-[38px] flex-1 font-semibold"
						onClick={() =>
							run("deploy", () => runServiceAction("deploy", service))
						}
					>
						Deploy
					</Button>
				)}
				<Button
					variant="outline"
					className="h-[38px] flex-1 border-v2-border-strong"
					onClick={onOpenAll}
				>
					All settings →
				</Button>
			</div>
			<div className="flex flex-wrap gap-1.5">
				{canDeploy && (
					<>
						{(service.type === "application" || service.type === "compose") && (
							<Button
								variant="outline"
								size="sm"
								onClick={() => run("redeploy", redeploy)}
							>
								Redeploy
							</Button>
						)}
						<Button
							variant="outline"
							size="sm"
							onClick={() =>
								run("start", () => runServiceAction("start", service))
							}
						>
							Start
						</Button>
						<Button
							variant="outline"
							size="sm"
							onClick={() =>
								run("stop", () => runServiceAction("stop", service))
							}
						>
							Stop
						</Button>
					</>
				)}
				{appName && (
					<DockerTerminalModal
						appName={appName}
						serverId={serverId ?? ""}
						appType={composeType}
						serviceId={service.id}
					>
						<Button variant="outline" size="sm">
							Terminal
						</Button>
					</DockerTerminalModal>
				)}
			</div>
		</div>
	);
};
