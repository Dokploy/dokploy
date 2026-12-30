import copy from "copy-to-clipboard";
import {
	ChevronDown,
	Copy,
	History,
	ListX,
	MoreHorizontal,
	MoreVertical,
	OctagonX,
	RefreshCw,
	Rocket,
	ScrollText,
	Trash2,
} from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
import { DateTooltip } from "~/components/shared/date-tooltip";
import { DialogAction } from "~/components/shared/dialog-action";
import { EmptyState, ListLoader } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { EASE_OUT } from "~/lib/motion";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";
import { ShowRollbackSettings } from "../rollbacks/show-rollback-settings";
import { CancelQueues } from "./cancel-queues";
import { ClearDeployments } from "./clear-deployments";
import { KillBuild } from "./kill-build";
import { RefreshToken } from "./refresh-token";
import { DeploymentDrawer, DeploymentStatusPill } from "./show-deployment";

interface Props {
	id: string;
	type:
		| "application"
		| "compose"
		| "schedule"
		| "server"
		| "backup"
		| "previewDeployment"
		| "volumeBackup";
	refreshToken?: string;
	serverId?: string;
	initialOpenId?: string;
}

type Deployment = RouterOutputs["deployment"]["allByType"][number];

const formatDuration = (seconds: number) => {
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	const remainingSeconds = seconds % 60;
	return `${minutes}m ${remainingSeconds}s`;
};

export const ShowDeployments = ({
	id,
	type,
	refreshToken,
	serverId,
	initialOpenId,
}: Props) => {
	const [activeLogId, setActiveLogId] = useState(initialOpenId);
	const [historyOpen, setHistoryOpen] = useState(true);
	const [removingDeploymentIds, setRemovingDeploymentIds] = useState<
		Set<string>
	>(new Set());
	const { data: deployments, isPending: isLoadingDeployments } =
		api.deployment.allByType.useQuery(
			{
				id,
				type,
			},
			{
				enabled: !!id,
				refetchInterval: (query) => (query.state.error ? false : 1000),
			},
		);

	const activeLog = deployments?.find((d) => d.deploymentId === activeLogId);

	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canDeploy = !!permissions?.deployment.create;
	const canCancel = !!permissions?.deployment.cancel;
	const canEditService = !!permissions?.service.create;

	const { mutateAsync: rollback, isPending: isRollingBack } =
		api.rollback.rollback.useMutation();
	const { mutateAsync: killProcess, isPending: isKillingProcess } =
		api.deployment.killProcess.useMutation();
	const { mutateAsync: removeDeployment } =
		api.deployment.removeDeployment.useMutation();

	// Cancel deployment mutations
	const {
		mutateAsync: cancelApplicationDeployment,
		isPending: isCancellingApp,
	} = api.application.cancelDeployment.useMutation();
	const {
		mutateAsync: cancelComposeDeployment,
		isPending: isCancellingCompose,
	} = api.compose.cancelDeployment.useMutation();

	const [url, setUrl] = useState("");

	const webhookUrl = useMemo(
		() =>
			`${url}/api/deploy${type === "compose" ? "/compose" : ""}/${refreshToken}`,
		[url, refreshToken, type],
	);

	// Check for stuck deployment (more than 9 minutes) - only for the most recent deployment
	const stuckDeployment = useMemo(() => {
		if (!isCloud || !deployments || deployments.length === 0) return null;

		const now = Date.now();
		const NINE_MINUTES = 10 * 60 * 1000; // 9 minutes in milliseconds

		// Get the most recent deployment (first in the list since they're sorted by date)
		const mostRecentDeployment = deployments[0];

		if (
			mostRecentDeployment?.status !== "running" ||
			!mostRecentDeployment.startedAt
		) {
			return null;
		}

		const startTime = new Date(mostRecentDeployment.startedAt).getTime();
		const elapsed = now - startTime;

		return elapsed > NINE_MINUTES ? mostRecentDeployment : null;
	}, [isCloud, deployments]);
	useEffect(() => {
		setUrl(document.location.origin);
	}, []);

	const isService = type === "application" || type === "compose";
	const [latest, ...history] = deployments ?? [];
	const active =
		latest && (latest.status === "done" || latest.status === "running")
			? latest
			: undefined;
	const past = active ? history : (deployments ?? []);
	// The list refetches every second; only measure and slide the rows when they really change.
	const slide = {
		layout: "position",
		layoutDependency: `${historyOpen}:${active?.deploymentId}:${deployments?.map((d) => d.deploymentId).join()}`,
	} as const;

	const durationOf = (deployment: Deployment) =>
		deployment.startedAt && deployment.finishedAt
			? formatDuration(
					Math.floor(
						(new Date(deployment.finishedAt).getTime() -
							new Date(deployment.startedAt).getTime()) /
							1000,
					),
				)
			: null;

	const remove = async (deployment: Deployment) => {
		setRemovingDeploymentIds((ids) =>
			new Set(ids).add(deployment.deploymentId),
		);
		try {
			await removeDeployment({ deploymentId: deployment.deploymentId });
			toast.success("Deployment deleted");
		} catch {
			toast.error("Error deleting deployment");
		} finally {
			setRemovingDeploymentIds((ids) => {
				const next = new Set(ids);
				next.delete(deployment.deploymentId);
				return next;
			});
		}
	};

	const renderRow = (deployment: Deployment, highlighted = false) => {
		const title = deployment.title?.trim() || "Deployment";
		const duration = durationOf(deployment);
		const canDelete =
			canCancel &&
			(deployment.status === "done" || deployment.status === "error");
		const canRollback =
			canDeploy &&
			!!deployment.rollback &&
			deployment.status === "done" &&
			type === "application";
		const canKill =
			canCancel && !!deployment.pid && deployment.status === "running";

		return (
			<motion.div
				key={deployment.deploymentId}
				{...slide}
				initial={{ opacity: 0, y: -12 }}
				animate={{
					opacity: removingDeploymentIds.has(deployment.deploymentId) ? 0.5 : 1,
					y: 0,
				}}
				exit={{ opacity: 0 }}
				className={cn(
					"relative flex items-center gap-4 rounded-lg border px-4 py-3 transition-colors hover:bg-muted",
					highlighted && "border-muted-foreground/30 bg-card",
				)}
			>
				<DeploymentStatusPill status={deployment.status} />
				<div className="flex min-w-0 flex-1 flex-col">
					<button
						type="button"
						onClick={() => setActiveLogId(deployment.deploymentId)}
						className="truncate text-left text-sm font-medium after:absolute after:inset-0 after:rounded-lg"
					>
						{title}
					</button>
					<span className="truncate text-xs text-muted-foreground">
						<DateTooltip date={deployment.createdAt} />
						{duration && ` · ${duration}`}
						{deployment.description?.trim() &&
							deployment.description.trim() !== title &&
							` · ${deployment.description
								.trim()
								.replace(/\b([0-9a-f]{7})[0-9a-f]{33}\b/gi, "$1")}`}
					</span>
				</div>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button
							variant="outline"
							size="icon"
							className="relative size-8 shrink-0 text-muted-foreground"
							aria-label="Deployment actions"
						>
							<MoreVertical className="size-4" />
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="w-48">
						<DropdownMenuItem
							onSelect={() => setActiveLogId(deployment.deploymentId)}
						>
							<ScrollText />
							View logs
						</DropdownMenuItem>
						{canRollback && (
							<DialogAction
								title="Rollback to this deployment?"
								description="The image is pulled from the registry and the application restarts with it."
								onClick={async () => {
									await rollback({
										rollbackId: deployment.rollback.rollbackId,
									})
										.then(() => toast.success("Rollback started"))
										.catch(() => toast.error("Error starting rollback"));
								}}
							>
								<DropdownMenuItem
									disabled={isRollingBack}
									onSelect={(e) => e.preventDefault()}
								>
									<History />
									Roll back to this
								</DropdownMenuItem>
							</DialogAction>
						)}
						{canKill && (
							<DialogAction
								title="Kill process?"
								description="Stops the running build process."
								type="destructive"
								onClick={async () => {
									await killProcess({ deploymentId: deployment.deploymentId })
										.then(() => toast.success("Process killed"))
										.catch(() => toast.error("Error killing process"));
								}}
							>
								<DropdownMenuItem
									disabled={isKillingProcess}
									onSelect={(e) => e.preventDefault()}
								>
									<OctagonX />
									Kill process
								</DropdownMenuItem>
							</DialogAction>
						)}
						{canDelete && (
							<DialogAction
								title="Delete deployment?"
								description="Removes this deployment and its logs."
								type="destructive"
								onClick={() => remove(deployment)}
							>
								<DropdownMenuItem
									variant="destructive"
									onSelect={(e) => e.preventDefault()}
								>
									<Trash2 />
									Delete logs
								</DropdownMenuItem>
							</DialogAction>
						)}
					</DropdownMenuContent>
				</DropdownMenu>
			</motion.div>
		);
	};

	const optionsMenu = isService &&
		(canDeploy || canCancel || canEditService) && (
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						variant="outline"
						size="icon"
						className="size-8 text-muted-foreground"
						aria-label="Deployment options"
					>
						<MoreHorizontal className="size-4" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-60">
					{refreshToken && (
						<DropdownMenuItem
							onSelect={() => {
								copy(webhookUrl);
								toast.success("Webhook URL copied");
							}}
						>
							<Copy />
							Copy webhook URL
						</DropdownMenuItem>
					)}
					{refreshToken && canEditService && (
						<RefreshToken id={id} type={type}>
							<DropdownMenuItem onSelect={(e) => e.preventDefault()}>
								<RefreshCw />
								Regenerate webhook
							</DropdownMenuItem>
						</RefreshToken>
					)}
					{type === "application" && canEditService && (
						<ShowRollbackSettings applicationId={id}>
							<DropdownMenuItem onSelect={(e) => e.preventDefault()}>
								<History />
								Rollback settings
							</DropdownMenuItem>
						</ShowRollbackSettings>
					)}
					{(canDeploy || canCancel) && <DropdownMenuSeparator />}
					{canCancel && (
						<KillBuild id={id} type={type}>
							<DropdownMenuItem onSelect={(e) => e.preventDefault()}>
								<OctagonX />
								Kill build
							</DropdownMenuItem>
						</KillBuild>
					)}
					{/* compose.cleanQueues checks deployment.create, application.cleanQueues checks deployment.cancel */}
					{(type === "compose" ? canDeploy : canCancel) && (
						<CancelQueues id={id} type={type}>
							<DropdownMenuItem onSelect={(e) => e.preventDefault()}>
								<ListX />
								Cancel queued deployments
							</DropdownMenuItem>
						</CancelQueues>
					)}
					{canDeploy && (
						<ClearDeployments id={id} type={type}>
							<DropdownMenuItem
								variant="destructive"
								onSelect={(e) => e.preventDefault()}
							>
								<Trash2 />
								Clear deployments
							</DropdownMenuItem>
						</ClearDeployments>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
		);

	return (
		<div className="flex flex-col gap-4">
			{stuckDeployment && isService && canCancel && (
				<AlertBlock type="warning">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<span>The build has been running for more than 10 minutes.</span>
						<Button
							variant="destructive"
							size="sm"
							isLoading={
								type === "application" ? isCancellingApp : isCancellingCompose
							}
							onClick={async () => {
								try {
									if (type === "application") {
										await cancelApplicationDeployment({ applicationId: id });
									} else {
										await cancelComposeDeployment({ composeId: id });
									}
									toast.success("Deployment cancellation requested");
								} catch (error) {
									toast.error(
										error instanceof Error
											? error.message
											: "Failed to cancel deployment",
									);
								}
							}}
						>
							Cancel deployment
						</Button>
					</div>
				</AlertBlock>
			)}

			{isLoadingDeployments ? (
				<ListLoader rows={3} />
			) : deployments?.length === 0 ? (
				<EmptyState
					icon={Rocket}
					title="No deployments yet"
					description="Deploy the service and its history shows up here."
				/>
			) : (
				<MotionConfig
					reducedMotion="user"
					transition={{ duration: 0.35, ease: EASE_OUT }}
				>
					{/* One flat list, so the running deployment slides into the history when a new one starts. */}
					<div className="relative flex flex-col gap-2">
						<AnimatePresence initial={false} mode="popLayout">
							{active
								? renderRow(active, true)
								: isService && (
										<motion.div
											key="inactive"
											{...slide}
											exit={{ opacity: 0 }}
											className="rounded-lg border border-dashed px-4 py-5 text-center text-sm text-muted-foreground"
										>
											There is no active deployment for this service.
										</motion.div>
									)}
							{past.length > 0 && (
								<motion.div
									key="history"
									{...slide}
									className="mt-2 flex items-center justify-between"
								>
									<button
										type="button"
										onClick={() => setHistoryOpen(!historyOpen)}
										className="app-label flex items-center gap-1.5 hover:text-foreground"
									>
										<ChevronDown
											className={cn(
												"size-3.5 transition-transform",
												!historyOpen && "-rotate-90",
											)}
										/>
										History
									</button>
									{optionsMenu}
								</motion.div>
							)}
							{historyOpen && past.map((deployment) => renderRow(deployment))}
						</AnimatePresence>
						{past.length === 0 && optionsMenu && (
							<div className="mt-2 flex justify-end">{optionsMenu}</div>
						)}
					</div>
				</MotionConfig>
			)}

			{activeLog && (
				<DeploymentDrawer
					key={activeLog.deploymentId}
					deployment={activeLog}
					serverId={activeLog.buildServerId || serverId}
					duration={durationOf(activeLog)}
					onClose={() => setActiveLogId(undefined)}
				/>
			)}
		</div>
	);
};
