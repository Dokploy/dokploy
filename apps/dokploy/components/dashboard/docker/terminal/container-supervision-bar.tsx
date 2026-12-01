import { Play, RotateCw, Square } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/utils/api";
import type { ContainerInspectSummary } from "./supervision-utils";

interface StatusProps {
	supervision: ContainerInspectSummary;
}

export const ContainerStatusBadges = ({ supervision }: StatusProps) => {
	const statusVariant = supervision.crashLooping
		? "red"
		: supervision.running
			? "green"
			: supervision.restarting
				? "yellow"
				: "red";

	return (
		<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
			<Badge variant={statusVariant} className="h-5 px-2 capitalize">
				{supervision.status}
			</Badge>
			{supervision.crashLooping && (
				<Badge variant="red" className="h-5 px-2">
					Crash loop
				</Badge>
			)}
			{supervision.oomKilled && (
				<Badge variant="red" className="h-5 px-2">
					OOMKilled
				</Badge>
			)}
			<span>
				Restarts: {supervision.restartCount} · Policy:{" "}
				{supervision.restartPolicy}
				{supervision.exitCode !== null &&
				(!supervision.running || supervision.exitCode !== 0)
					? ` · Exit: ${supervision.exitCode}`
					: ""}
			</span>
		</div>
	);
};

interface ActionsProps {
	containerId: string;
	serverId?: string;
	serviceId?: string;
	supervision: ContainerInspectSummary;
	onRefetch: () => Promise<unknown>;
	onReconnect: () => void;
}

export const ContainerLifecycleActions = ({
	containerId,
	serverId,
	serviceId,
	supervision,
	onRefetch,
	onReconnect,
}: ActionsProps) => {
	const [actionLoading, setActionLoading] = useState<
		"start" | "restart" | "stop" | null
	>(null);

	const startMutation = api.docker.startContainer.useMutation();
	const restartMutation = api.docker.restartContainer.useMutation();
	const stopMutation = api.docker.stopContainer.useMutation();

	const handleAction = async (
		action: "start" | "restart" | "stop",
		mutation:
			| typeof startMutation
			| typeof restartMutation
			| typeof stopMutation,
	) => {
		setActionLoading(action);
		try {
			await mutation.mutateAsync({
				containerId,
				serverId: serverId || undefined,
				serviceId: serviceId || undefined,
			});
			const pastTense = action === "stop" ? "stopped" : `${action}ed`;
			toast.success(`Container ${pastTense} successfully`);
			await onRefetch();
			if (action === "start" || action === "restart") {
				onReconnect();
			}
		} catch (error) {
			toast.error(
				`Failed to ${action} container: ${error instanceof Error ? error.message : "Unknown error"}`,
			);
		} finally {
			setActionLoading(null);
		}
	};

	return (
		<div className="flex items-center gap-2">
			{!supervision.running && (
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="h-9"
					disabled={actionLoading !== null}
					onClick={() => handleAction("start", startMutation)}
				>
					<Play className="size-4" />
					Start
				</Button>
			)}
			<Button
				type="button"
				variant="outline"
				size="sm"
				className="h-9"
				disabled={actionLoading !== null}
				onClick={() => handleAction("restart", restartMutation)}
			>
				<RotateCw
					className={`size-4 ${actionLoading === "restart" ? "animate-spin" : ""}`}
				/>
				Restart
			</Button>
			{supervision.running && (
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="h-9"
					disabled={actionLoading !== null}
					onClick={() => handleAction("stop", stopMutation)}
				>
					<Square className="size-4" />
					Stop
				</Button>
			)}
		</div>
	);
};
