import { CheckCircle2, Loader2, Power, RefreshCw, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";

interface GPUSupportProps {
	serverId?: string;
}

export function GPUSupport({ serverId }: GPUSupportProps) {
	const [isLoading, setIsLoading] = useState(false);
	const [isRefreshing, setIsRefreshing] = useState(false);
	const utils = api.useContext();

	const {
		data: gpuStatus,
		isLoading: isChecking,
		refetch,
	} = api.settings.checkGPUStatus.useQuery(
		{ serverId },
		{
			enabled: serverId !== undefined,
		},
	);

	const setupGPU = api.settings.setupGPU.useMutation({
		onMutate: () => {
			setIsLoading(true);
		},
		onSuccess: async () => {
			toast.success("GPU support enabled successfully");
			setIsLoading(false);
			await utils.settings.checkGPUStatus.invalidate({ serverId });
		},
		onError: (error) => {
			toast.error(
				error.message ||
					"Failed to enable GPU support. Please check server logs.",
			);
			setIsLoading(false);
		},
	});

	const handleRefresh = async () => {
		setIsRefreshing(true);
		try {
			await utils.settings.checkGPUStatus.invalidate({ serverId });
			await refetch();
		} catch {
			toast.error("Failed to refresh GPU status");
		} finally {
			setIsRefreshing(false);
		}
	};
	useEffect(() => {
		handleRefresh();
	}, []);

	const handleEnableGPU = async () => {
		if (serverId === undefined) {
			toast.error("No server selected");
			return;
		}

		try {
			await setupGPU.mutateAsync({ serverId });
		} catch {
			// Error handling is done in mutation's onError
		}
	};

	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center justify-between gap-2">
				<p className="text-xs text-muted-foreground">
					Needs an NVIDIA GPU with drivers, CUDA and the NVIDIA Container
					Runtime installed.
				</p>
				<div className="flex items-center gap-1.5">
					<Button
						variant="outline"
						size="icon-sm"
						aria-label="Refresh GPU status"
						onClick={handleRefresh}
						disabled={isChecking || isRefreshing}
					>
						<RefreshCw
							className={`size-3.5 ${isChecking || isRefreshing ? "animate-spin" : ""}`}
						/>
					</Button>
					<DialogAction
						title="Enable GPU support?"
						description="Enables GPU support for Docker Swarm on this server. The hardware and drivers must already be installed."
						onClick={handleEnableGPU}
					>
						<Button
							size="xs"
							isLoading={isLoading}
							disabled={isLoading || serverId === undefined || isChecking}
						>
							<Power />
							{gpuStatus?.swarmEnabled ? "Reconfigure GPU" : "Enable GPU"}
						</Button>
					</DialogAction>
				</div>
			</div>
			{isChecking ? (
				<div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
					<Loader2 className="size-4 animate-spin" />
					Checking GPU status
				</div>
			) : (
				<>
					<div className="grid gap-2.5 rounded-lg border border-border p-4">
						<span className="app-label">Prerequisites</span>
						<StatusRow
							label="NVIDIA Driver"
							isEnabled={gpuStatus?.driverInstalled}
							description={
								gpuStatus?.driverVersion
									? `Installed (v${gpuStatus.driverVersion})`
									: "Not Installed"
							}
						/>
						<StatusRow
							label="GPU Model"
							value={gpuStatus?.gpuModel || "Not Detected"}
							showIcon={false}
						/>
						<StatusRow
							label="GPU Memory"
							value={gpuStatus?.memoryInfo || "Not Available"}
							showIcon={false}
						/>
						<StatusRow
							label="Available GPUs"
							value={gpuStatus?.availableGPUs || 0}
							showIcon={false}
						/>
						<StatusRow
							label="CUDA Support"
							isEnabled={gpuStatus?.cudaSupport}
							description={
								gpuStatus?.cudaVersion
									? `Available (v${gpuStatus.cudaVersion})`
									: "Not Available"
							}
						/>
						<StatusRow
							label="NVIDIA Container Runtime"
							isEnabled={gpuStatus?.runtimeInstalled}
							description={
								gpuStatus?.runtimeInstalled ? "Installed" : "Not Installed"
							}
						/>
					</div>
					<div className="grid gap-2.5 rounded-lg border border-border p-4">
						<span className="app-label">Swarm GPU</span>
						<StatusRow
							label="Runtime Configuration"
							isEnabled={gpuStatus?.runtimeConfigured}
							description={
								gpuStatus?.runtimeConfigured
									? "Default Runtime"
									: "Not Default Runtime"
							}
						/>
						<StatusRow
							label="Swarm GPU Support"
							isEnabled={gpuStatus?.swarmEnabled}
							description={
								gpuStatus?.swarmEnabled
									? `Enabled (${gpuStatus.gpuResources} GPU${gpuStatus.gpuResources !== 1 ? "s" : ""})`
									: "Not Enabled"
							}
						/>
					</div>
				</>
			)}
		</div>
	);
}

interface StatusRowProps {
	label: string;
	isEnabled?: boolean;
	description?: string;
	value?: string | number;
	showIcon?: boolean;
}

export function StatusRow({
	label,
	isEnabled,
	description,
	value,
	showIcon = true,
}: StatusRowProps) {
	return (
		<div className="flex items-center justify-between">
			<span className="text-sm">{label}</span>
			<div className="flex items-center gap-2">
				{showIcon ? (
					<>
						<span
							className={`text-sm ${isEnabled ? "text-green-600 dark:text-green-500" : "text-destructive"}`}
						>
							{description || (isEnabled ? "Installed" : "Not Installed")}
						</span>
						{isEnabled ? (
							<CheckCircle2 className="size-4 text-green-600 dark:text-green-500" />
						) : (
							<XCircle className="size-4 text-destructive" />
						)}
					</>
				) : (
					<span className="text-sm text-muted-foreground">{value}</span>
				)}
			</div>
		</div>
	);
}
