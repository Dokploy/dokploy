import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";

interface Props {
	serverId?: string;
	variant?: "default" | "outline";
	label?: string;
}

export const RedeployAgentButton = ({
	serverId,
	variant = "default",
	label = "Redeploy agent",
}: Props) => {
	const utils = api.useUtils();
	const remote = api.server.setupMonitoring.useMutation();
	const local = api.admin.setupMonitoring.useMutation();
	const isPending = remote.isPending || local.isPending;

	const redeploy = async () => {
		try {
			if (serverId) {
				await remote.mutateAsync({ serverId });
			} else {
				await local.mutateAsync();
			}
			toast.success("Monitoring agent deployed", {
				description: "First metrics arrive in a few seconds.",
			});
			setTimeout(() => {
				utils.server.getAgentMetrics.invalidate();
				utils.server.getAgentLatestContainers.invalidate();
			}, 10_000);
		} catch (error) {
			toast.error("Error deploying the monitoring agent", {
				description: error instanceof Error ? error.message : undefined,
			});
		}
	};

	return (
		<Button variant={variant} onClick={redeploy} isLoading={isPending}>
			{!isPending && <RefreshCw className="size-4" />}
			{label}
		</Button>
	);
};
