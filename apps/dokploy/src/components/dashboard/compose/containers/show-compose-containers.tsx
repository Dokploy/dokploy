import {
	Ban,
	Box,
	Loader2,
	MoreHorizontal,
	Play,
	RefreshCw,
	ScrollText,
	X,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { toast } from "sonner";
import { StackedPanel } from "~/components/dashboard/application/deployments/show-deployment";
import { ShowContainerConfig } from "~/components/dashboard/docker/config/show-container-config";
import { ShowContainerMounts } from "~/components/dashboard/docker/mounts/show-container-mounts";
import { ShowContainerNetworks } from "~/components/dashboard/docker/networks/show-container-networks";
import { DockerTerminalModal } from "~/components/dashboard/docker/terminal/docker-terminal-modal";
import {
	EmptyState,
	ListLoader,
	ListToolbar,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

const DockerLogsId = lazy(() =>
	import("~/components/dashboard/docker/logs/docker-logs-id").then((e) => ({
		default: e.DockerLogsId,
	})),
);

interface Props {
	appName: string;
	serverId?: string;
	appType: "stack" | "docker-compose";
	serviceId?: string;
}

export const ShowComposeContainers = ({
	appName,
	appType,
	serverId,
	serviceId,
}: Props) => {
	const { data, isPending, isFetching, refetch } =
		api.docker.getContainersByAppNameMatch.useQuery(
			{
				appName,
				appType,
				serverId,
			},
			{
				enabled: !!appName,
			},
		);

	return (
		<div className="flex flex-col gap-3">
			<ListToolbar count={data?.length ?? 0} noun="container">
				<Button
					variant="ghost"
					size="icon-sm"
					className="text-muted-foreground"
					aria-label="Refresh"
					onClick={() => refetch()}
					disabled={isFetching}
				>
					<RefreshCw className={cn("size-3.5", isFetching && "animate-spin")} />
				</Button>
			</ListToolbar>
			{isPending ? (
				<ListLoader rows={2} />
			) : !data || data.length === 0 ? (
				<EmptyState
					icon={Box}
					title="No containers"
					description="Deploy the compose to see its containers here."
				/>
			) : (
				<RowList>
					{data.map((container) => (
						<ContainerRow
							key={container.name}
							container={container}
							serverId={serverId}
							serviceId={serviceId}
							onActionComplete={() => refetch()}
						/>
					))}
				</RowList>
			)}
		</div>
	);
};

const STATE_TONE: Record<string, "success" | "warning" | "error" | "muted"> = {
	running: "success",
	starting: "warning",
	preparing: "warning",
	pending: "warning",
	restarting: "warning",
	exited: "muted",
	ready: "muted",
};

interface ContainerRowProps {
	container: {
		containerId: string;
		name: string;
		state: string;
		status: string;
		node?: string;
	};
	serverId?: string;
	serviceId?: string;
	onActionComplete: () => void;
}

const ContainerRow = ({
	container,
	serverId,
	serviceId,
	onActionComplete,
}: ContainerRowProps) => {
	const [logsOpen, setLogsOpen] = useState(false);
	const [actionLoading, setActionLoading] = useState<string | null>(null);

	const restartMutation = api.docker.restartContainer.useMutation();
	const startMutation = api.docker.startContainer.useMutation();
	const stopMutation = api.docker.stopContainer.useMutation();
	const killMutation = api.docker.killContainer.useMutation();

	const handleAction = async (
		action: string,
		mutationFn: typeof restartMutation,
	) => {
		setActionLoading(action);
		try {
			await mutationFn.mutateAsync({
				containerId: container.containerId,
				serverId,
			});
			toast.success(`Container ${action} successfully`);
			onActionComplete();
		} catch (error) {
			toast.error(
				`Failed to ${action} container: ${error instanceof Error ? error.message : "Unknown error"}`,
			);
		} finally {
			setActionLoading(null);
		}
	};

	const shortName = container.name;

	return (
		<Row
			title={
				<span className="truncate" title={container.name}>
					{shortName}
				</span>
			}
			meta={[
				container.status,
				container.node,
				container.containerId?.slice(0, 12),
			]
				.filter(Boolean)
				.join(" · ")}
			status={
				<StatusPill tone={STATE_TONE[container.state] ?? "error"}>
					{container.state}
				</StatusPill>
			}
			actions={
				container.containerId ? (
					<>
						<Button
							variant="ghost"
							size="icon-sm"
							className="text-muted-foreground"
							aria-label="View logs"
							title="Logs"
							onClick={() => setLogsOpen(true)}
						>
							<ScrollText className="size-3.5" />
						</Button>
						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<Button
									variant="ghost"
									size="icon-sm"
									className="text-muted-foreground"
									aria-label="Container actions"
								>
									{actionLoading ? (
										<Loader2 className="size-3.5 animate-spin" />
									) : (
										<MoreHorizontal className="size-3.5" />
									)}
								</Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent align="end" className="w-44">
								<DockerTerminalModal
									containerId={container.containerId}
									serverId={serverId || ""}
									serviceId={serviceId}
								>
									Terminal
								</DockerTerminalModal>
								<ShowContainerConfig
									containerId={container.containerId}
									serverId={serverId || ""}
								/>
								<ShowContainerMounts
									containerId={container.containerId}
									serverId={serverId || ""}
								/>
								<ShowContainerNetworks
									containerId={container.containerId}
									serverId={serverId || ""}
								/>
								<DropdownMenuSeparator />
								<DropdownMenuItem
									disabled={actionLoading !== null}
									onClick={() => handleAction("restart", restartMutation)}
								>
									<RefreshCw className="text-muted-foreground" />
									Restart
								</DropdownMenuItem>
								<DropdownMenuItem
									disabled={actionLoading !== null}
									onClick={() => handleAction("start", startMutation)}
								>
									<Play className="text-muted-foreground" />
									Start
								</DropdownMenuItem>
								<DropdownMenuItem
									disabled={actionLoading !== null}
									onClick={() => handleAction("stop", stopMutation)}
								>
									<Ban className="text-muted-foreground" />
									Stop
								</DropdownMenuItem>
								<DropdownMenuItem
									className="text-destructive focus:text-destructive"
									disabled={actionLoading !== null}
									onClick={() => handleAction("kill", killMutation)}
								>
									<X />
									Kill
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
						{logsOpen && (
							<StackedPanel
								title={shortName}
								status={
									<StatusPill tone={STATE_TONE[container.state] ?? "error"}>
										{container.state}
									</StatusPill>
								}
								meta={container.status}
								onClose={() => setLogsOpen(false)}
							>
								<Suspense>
									<DockerLogsId
										containerId={container.containerId}
										serverId={serverId}
										runType="native"
										serviceId={serviceId}
										fill
									/>
								</Suspense>
							</StackedPanel>
						)}
					</>
				) : null
			}
		/>
	);
};
