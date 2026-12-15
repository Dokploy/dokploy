import {
	ArrowUpRight,
	ClipboardList,
	FileText,
	GitBranch,
	GitPullRequest,
	Hammer,
	Pencil,
	Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { api } from "~/utils/api";
import { ShowModalLogs } from "../../settings/web-server/show-modal-logs";
import { ShowDeploymentsModal } from "../deployments/show-deployments-modal";
import { AddPreviewDomain } from "./add-preview-domain";
import { ShowPreviewSettings } from "./show-preview-settings";

interface Props {
	applicationId: string;
}

export const ShowPreviewDeployments = ({ applicationId }: Props) => {
	const { data } = api.application.one.useQuery({ applicationId });
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canEditService = !!permissions?.service.create;

	const { mutateAsync: deletePreviewDeployment, isPending } =
		api.previewDeployment.delete.useMutation();

	const { mutateAsync: redeployPreviewDeployment } =
		api.previewDeployment.redeploy.useMutation();

	const {
		data: previewDeployments,
		refetch: refetchPreviewDeployments,
		isLoading: isLoadingPreviewDeployments,
	} = api.previewDeployment.all.useQuery(
		{ applicationId },
		{
			enabled: !!applicationId,
			refetchInterval: 2000,
		},
	);

	const handleDeletePreviewDeployment = async (previewDeploymentId: string) => {
		deletePreviewDeployment({
			previewDeploymentId: previewDeploymentId,
		})
			.then(() => {
				refetchPreviewDeployments();
				toast.success("Preview deployment deleted");
			})
			.catch((error) => {
				toast.error(error.message);
			});
	};

	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between gap-4">
				<CardTitle>Preview deployments</CardTitle>
				{data?.isPreviewDeploymentsActive && canEditService && (
					<ShowPreviewSettings applicationId={applicationId} />
				)}
			</CardHeader>
			<CardContent>
				{!data?.isPreviewDeploymentsActive ? (
					<div className="flex items-center justify-between gap-3">
						<p className="text-sm text-v2-muted">
							Deploy every pull request to its own URL.
						</p>
						{canEditService && (
							<ShowPreviewSettings applicationId={applicationId} />
						)}
					</div>
				) : isLoadingPreviewDeployments ? (
					<ListLoader rows={2} />
				) : !previewDeployments?.length ? (
					<EmptyState
						icon={GitPullRequest}
						title="No preview deployments"
						description="Open a pull request to deploy a preview of it."
					/>
				) : (
					<RowList>
						{previewDeployments.map((deployment) => {
							const domain = deployment.domain;
							const url = domain
								? `${domain.https ? "https" : "http"}://${domain.host}${domain.path || "/"}`
								: null;
							const status = STATUS[deployment.previewStatus] ?? IDLE;
							return (
								<Row
									key={deployment.previewDeploymentId}
									title={
										<a
											href={deployment.pullRequestURL}
											target="_blank"
											rel="noopener"
											className="flex min-w-0 items-center gap-1.5 hover:underline"
										>
											<span className="shrink-0 font-normal text-v2-muted">
												#{deployment.pullRequestNumber}
											</span>
											<span className="truncate">
												{deployment.pullRequestTitle}
											</span>
										</a>
									}
									meta={
										<span className="flex min-w-0 items-center gap-1.5">
											<GitBranch className="size-3 shrink-0" />
											<span className="shrink-0">{deployment.branch}</span>
											{url && (
												<>
													<span>·</span>
													<a
														href={url}
														target="_blank"
														rel="noopener"
														className="inline-flex min-w-0 items-center gap-0.5 text-foreground/80 hover:underline"
													>
														<span className="truncate">{domain?.host}</span>
														<ArrowUpRight className="size-3 shrink-0" />
													</a>
												</>
											)}
										</span>
									}
									status={
										<StatusPill tone={status.tone}>{status.label}</StatusPill>
									}
									actions={
										<>
											{permissions?.docker.read && (
												<ShowModalLogs
													appName={deployment.appName}
													serverId={data?.serverId || ""}
												>
													<Button
														variant="ghost"
														size="icon-sm"
														className="text-v2-muted"
														aria-label="Logs"
													>
														<FileText className="size-3.5" />
													</Button>
												</ShowModalLogs>
											)}
											<ShowDeploymentsModal
												id={deployment.previewDeploymentId}
												type="previewDeployment"
												serverId={data?.serverId || ""}
											>
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-v2-muted"
													aria-label="Deployments"
												>
													<ClipboardList className="size-3.5" />
												</Button>
											</ShowDeploymentsModal>
											{permissions?.deployment.create && (
												<DialogAction
													title="Rebuild preview"
													description="Rebuilds this preview without pulling new code."
													type="default"
													onClick={async () => {
														await redeployPreviewDeployment({
															previewDeploymentId:
																deployment.previewDeploymentId,
														})
															.then(() => {
																toast.success("Rebuild started");
																refetchPreviewDeployments();
															})
															.catch(() => {
																toast.error(
																	"Error rebuilding preview deployment",
																);
															});
													}}
												>
													<Button
														variant="ghost"
														size="icon-sm"
														className="text-v2-muted"
														aria-label="Rebuild"
														disabled={deployment.previewStatus === "running"}
													>
														<Hammer className="size-3.5" />
													</Button>
												</DialogAction>
											)}
											{permissions?.domain.create && (
												<AddPreviewDomain
													previewDeploymentId={deployment.previewDeploymentId}
													domainId={domain?.domainId}
												>
													<Button
														variant="ghost"
														size="icon-sm"
														className="text-v2-muted"
														aria-label="Edit domain"
													>
														<Pencil className="size-3.5" />
													</Button>
												</AddPreviewDomain>
											)}
											{permissions?.deployment.cancel && (
												<DialogAction
													type="destructive"
													title="Delete preview"
													description={`The preview for #${deployment.pullRequestNumber} and its containers will be removed.`}
													onClick={() =>
														handleDeletePreviewDeployment(
															deployment.previewDeploymentId,
														)
													}
												>
													<Button
														variant="ghost"
														size="icon-sm"
														className="text-v2-muted hover:text-red-500"
														aria-label="Delete"
														isLoading={isPending}
													>
														<Trash2 className="size-3.5" />
													</Button>
												</DialogAction>
											)}
										</>
									}
								/>
							);
						})}
					</RowList>
				)}
			</CardContent>
		</Card>
	);
};

const STATUS: Record<
	string,
	{ label: string; tone: "success" | "warning" | "error" | "muted" }
> = {
	done: { label: "Ready", tone: "success" },
	running: { label: "Building", tone: "warning" },
	error: { label: "Failed", tone: "error" },
};

const IDLE = { label: "Idle", tone: "muted" } as const;
