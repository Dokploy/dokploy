import {
	CheckCircle2,
	Download,
	Loader2,
	Power,
	RefreshCw,
	XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
	const [isInstallingToolkit, setIsInstallingToolkit] = useState(false);
	const [isUpdatingToolkit, setIsUpdatingToolkit] = useState(false);
	const [restartMode, setRestartMode] = useState<"setup" | "restore" | null>(
		null,
	);
	const [expectedSchedulingMode, setExpectedSchedulingMode] = useState<
		"uuid" | "count"
	>("uuid");
	const isAwaitingRestart = restartMode !== null;
	const utils = api.useContext();

	const {
		data: gpuStatus,
		isLoading: isChecking,
		refetch,
		error: statusError,
	} = api.settings.checkGPUStatus.useQuery(
		{ serverId },
		{
			enabled: serverId !== undefined,
		},
	);
	const { data: backups } = api.settings.listGPUConfigBackups.useQuery(
		{ serverId },
		{
			enabled: serverId !== undefined,
		},
	);
	const canCheckToolkitUpdate = Boolean(
		serverId !== undefined &&
			gpuStatus?.runtimeInstalled &&
			gpuStatus.toolkitInstall?.supported,
	);
	const { data: toolkitUpdate } =
		api.settings.checkGPUContainerToolkitUpdate.useQuery(
			{ serverId },
			{
				enabled: canCheckToolkitUpdate,
			},
		);

	const refetchRef = useRef(refetch);
	refetchRef.current = refetch;

	useEffect(() => {
		if (restartMode === null || serverId === undefined) return;
		let cancelled = false;
		let attempt = 0;
		let timer: ReturnType<typeof setTimeout>;

		const poll = async () => {
			if (cancelled) return;
			try {
				const result = await refetchRef.current();
				if (result.error) throw result.error;
				const status = result.data;
				const setupComplete =
					restartMode === "setup" &&
					status?.swarmEnabled &&
					status.runtimeConfigured &&
					status.gpuSchedulingMode === expectedSchedulingMode &&
					status.gpuResources === status.availableGPUs;
				const restoreComplete =
					restartMode === "restore" &&
					status !== undefined &&
					status.errors.length === 0;
				if (setupComplete || restoreComplete) {
					if (!cancelled) {
						setRestartMode(null);
						toast.success(
							restartMode === "setup"
								? "GPU status updated after Docker restart"
								: "Docker restarted and GPU status refreshed",
						);
					}
					return;
				}
			} catch {
				// Docker may be restarting; keep polling.
			}
			attempt += 1;
			if (attempt >= 12) {
				if (!cancelled) {
					setRestartMode(null);
					toast.error(
						"GPU status did not update after the Docker restart. Refresh manually when Docker is back.",
					);
				}
				return;
			}
			timer = setTimeout(poll, Math.min(2000 + attempt * 1000, 6000));
		};

		// The containerized setup path schedules Docker restart after 5 seconds.
		timer = setTimeout(poll, 6500);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [restartMode, expectedSchedulingMode, serverId]);

	const setupGPU = api.settings.setupGPU.useMutation({
		onMutate: () => {
			setIsLoading(true);
		},
		onSuccess: async (result) => {
			const description = result.backupDirectory
				? `Backup saved to ${result.backupDirectory}`
				: undefined;
			if (result.restartScheduled) {
				toast.success(
					"GPU setup applied. Docker will restart shortly; status will refresh automatically.",
					{ description },
				);
				setExpectedSchedulingMode(result.gpuSchedulingMode);
				setRestartMode("setup");
			} else if (result.restartRequired) {
				toast.warning(
					"GPU setup applied. Restart Docker manually to finish enabling GPU support.",
					{ description },
				);
			} else if (result.changed) {
				toast.success("GPU support enabled successfully", { description });
			} else {
				toast.success("GPU support is already configured");
			}
			setIsLoading(false);
			await utils.settings.listGPUConfigBackups.invalidate({ serverId });
			if (!result.restartScheduled) {
				await utils.settings.checkGPUStatus.invalidate({ serverId });
			}
		},
		onError: (error) => {
			toast.error(
				error.message ||
					"Failed to enable GPU support. Please check server logs.",
			);
			setIsLoading(false);
		},
	});

	const installToolkit = api.settings.installGPUContainerToolkit.useMutation({
		onMutate: () => {
			setIsInstallingToolkit(true);
		},
		onSuccess: async (result) => {
			toast.success(
				result.alreadyInstalled
					? "NVIDIA Container Toolkit is already installed"
					: "NVIDIA Container Toolkit installed. You can now enable GPU support.",
			);
			await Promise.all([
				utils.settings.checkGPUStatus.invalidate({ serverId }),
				utils.settings.checkGPUContainerToolkitUpdate.invalidate({
					serverId,
				}),
			]);
			await refetch();
		},
		onError: (error) => {
			toast.error(
				error.message ||
					"Failed to install NVIDIA Container Toolkit. Check the server logs.",
			);
		},
		onSettled: () => {
			setIsInstallingToolkit(false);
		},
	});

	const updateToolkit = api.settings.updateGPUContainerToolkit.useMutation({
		onMutate: () => {
			setIsUpdatingToolkit(true);
		},
		onSuccess: async (result) => {
			toast.success(
				result.updated
					? "NVIDIA Container Toolkit updated"
					: "NVIDIA Container Toolkit is already up to date",
			);
			await Promise.all([
				utils.settings.checkGPUStatus.invalidate({ serverId }),
				utils.settings.checkGPUContainerToolkitUpdate.invalidate({
					serverId,
				}),
			]);
			await refetch();
		},
		onError: (error) => {
			toast.error(
				error.message ||
					"Failed to update NVIDIA Container Toolkit. Check the server logs.",
			);
		},
		onSettled: () => {
			setIsUpdatingToolkit(false);
		},
	});

	const restoreGPU = api.settings.restoreGPUConfig.useMutation({
		onMutate: () => {
			setIsLoading(true);
		},
		onSuccess: async (result) => {
			if (result.restartScheduled) {
				toast.success(
					"GPU configuration restored. Docker will restart shortly; status will refresh automatically.",
					{ description: `Restored from ${result.backupDirectory}` },
				);
				setRestartMode("restore");
			} else if (result.restartRequired) {
				toast.warning(
					"GPU configuration restored. Restart Docker manually to apply it.",
					{ description: `Restored from ${result.backupDirectory}` },
				);
			} else {
				toast.success("Previous GPU configuration restored", {
					description: `Restored from ${result.backupDirectory}`,
				});
			}
			setIsLoading(false);
			if (!result.restartScheduled) {
				await utils.settings.checkGPUStatus.invalidate({ serverId });
			}
		},
		onError: (error) => {
			toast.error(
				error.message ||
					"Failed to restore GPU configuration. Please check server logs.",
			);
			setIsLoading(false);
		},
	});

	const handleRefresh = async () => {
		setIsRefreshing(true);
		try {
			await Promise.all([
				utils.settings.checkGPUStatus.invalidate({ serverId }),
				utils.settings.checkGPUContainerToolkitUpdate.invalidate({
					serverId,
				}),
			]);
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

	const handleInstallToolkit = async () => {
		if (serverId === undefined) {
			toast.error("No server selected");
			return;
		}

		try {
			await installToolkit.mutateAsync({ serverId });
		} catch {
			// Error handling is done in mutation's onError
		}
	};

	const handleUpdateToolkit = async () => {
		if (serverId === undefined) {
			toast.error("No server selected");
			return;
		}

		try {
			await updateToolkit.mutateAsync({ serverId });
		} catch {
			// Error handling is done in mutation's onError
		}
	};

	const handleRestoreGPU = async (backupDirectory: string) => {
		if (serverId === undefined) {
			toast.error("No server selected");
			return;
		}

		try {
			await restoreGPU.mutateAsync({ serverId, backupDirectory });
		} catch {
			// Error handling is done in mutation's onError
		}
	};

	const canInstallToolkit = Boolean(
		gpuStatus &&
			!gpuStatus.runtimeInstalled &&
			gpuStatus.driverInstalled &&
			gpuStatus.availableGPUs > 0 &&
			gpuStatus.toolkitInstall?.supported,
	);
	const showDriverRequiredNote = Boolean(
		gpuStatus &&
			!gpuStatus.runtimeInstalled &&
			(!gpuStatus.driverInstalled || gpuStatus.availableGPUs < 1),
	);
	const showManualToolkitNote = Boolean(
		gpuStatus &&
			!gpuStatus.runtimeInstalled &&
			!canInstallToolkit &&
			!showDriverRequiredNote,
	);
	const showToolkitUpdate = Boolean(
		gpuStatus?.runtimeInstalled &&
			toolkitUpdate?.supported &&
			toolkitUpdate.updateAvailable,
	);
	const actionsDisabled = isLoading || isInstallingToolkit || isUpdatingToolkit;

	return (
		<div className="flex min-w-0 flex-col gap-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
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
						disabled={isChecking || isRefreshing || actionsDisabled}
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
							size="sm"
							isLoading={isLoading}
							disabled={
								actionsDisabled ||
								serverId === undefined ||
								isChecking ||
								isAwaitingRestart
							}
						>
							<Power />
							{gpuStatus?.swarmEnabled ? "Reconfigure GPU" : "Enable GPU"}
						</Button>
					</DialogAction>
				</div>
			</div>
			{isAwaitingRestart ? (
				<div className="flex items-center gap-2 rounded-lg border border-border p-3 text-xs text-muted-foreground">
					<Loader2 className="size-3.5 animate-spin" />
					Dokploy is reconnecting after the Docker restart…
				</div>
			) : null}
			{isChecking ? (
				<div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
					<Loader2 className="size-4 animate-spin" />
					Checking GPU status
				</div>
			) : statusError ? (
				<div className="rounded-lg border border-destructive/40 p-4 text-sm text-destructive">
					Failed to check GPU status: {statusError.message}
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
						{showToolkitUpdate ? (
							<div className="mt-1 flex flex-col gap-2 rounded-md border border-border/70 bg-muted/30 p-3">
								<p className="text-xs text-muted-foreground">
									A newer NVIDIA Container Toolkit version is available
									{toolkitUpdate?.installedVersion &&
									toolkitUpdate?.availableVersion
										? ` (${toolkitUpdate.installedVersion} → ${toolkitUpdate.availableVersion})`
										: ""}
									. Updating does not install GPU drivers or restart Docker.
								</p>
								<div className="flex justify-end">
									<DialogAction
										title="Update NVIDIA Container Toolkit?"
										description="This upgrades the NVIDIA Container Toolkit from NVIDIA's package repository. It does not install GPU drivers or restart Docker, and may update system packages."
										onClick={handleUpdateToolkit}
										disabled={
											actionsDisabled ||
											serverId === undefined ||
											isAwaitingRestart
										}
									>
										<Button
											size="sm"
											variant="outline"
											isLoading={isUpdatingToolkit}
											disabled={
												actionsDisabled ||
												serverId === undefined ||
												isAwaitingRestart
											}
										>
											<RefreshCw />
											{isUpdatingToolkit
												? "Updating..."
												: "Update NVIDIA Container Toolkit"}
										</Button>
									</DialogAction>
								</div>
							</div>
						) : null}
						{canInstallToolkit ? (
							<div className="mt-1 flex flex-col gap-2 rounded-md border border-border/70 bg-muted/30 p-3">
								<p className="text-xs text-muted-foreground">
									Install the NVIDIA Container Toolkit automatically from
									NVIDIA&apos;s official package repository. This does not
									install GPU drivers or restart Docker.
								</p>
								<div className="flex justify-end">
									<DialogAction
										title="Install NVIDIA Container Toolkit?"
										description="This installs the NVIDIA Container Toolkit from NVIDIA's official package repository. It does not install GPU drivers or restart Docker, and may update system packages."
										onClick={handleInstallToolkit}
										disabled={
											isInstallingToolkit ||
											actionsDisabled ||
											serverId === undefined ||
											isAwaitingRestart
										}
									>
										<Button
											size="sm"
											variant="outline"
											isLoading={isInstallingToolkit}
											disabled={
												isInstallingToolkit ||
												actionsDisabled ||
												serverId === undefined ||
												isAwaitingRestart
											}
										>
											<Download />
											{isInstallingToolkit
												? "Installing..."
												: "Install NVIDIA Container Toolkit"}
										</Button>
									</DialogAction>
								</div>
							</div>
						) : null}
						{showDriverRequiredNote ? (
							<p className="text-xs text-muted-foreground">
								Install NVIDIA GPU drivers and verify the GPU is available
								first. Automatic driver installation is not supported.
							</p>
						) : null}
						{showManualToolkitNote ? (
							<p className="text-xs text-muted-foreground">
								Automatic NVIDIA Container Toolkit installation is not supported
								on this server.
								{gpuStatus?.toolkitInstall?.reason
									? ` ${gpuStatus.toolkitInstall.reason}`
									: ""}{" "}
								Install it manually using the{" "}
								<a
									href="https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html"
									target="_blank"
									rel="noreferrer"
									className="underline"
								>
									NVIDIA Container Toolkit guide
								</a>
								.
							</p>
						) : null}
					</div>
					{gpuStatus?.gpus?.length ? (
						<div className="grid min-w-0 gap-2 rounded-lg border border-border p-4">
							<span className="app-label">Detected GPUs</span>
							{gpuStatus.gpus.map((gpu) => (
								<div
									key={gpu.uuid ?? gpu.index}
									className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
								>
									<div className="min-w-0">
										<p className="break-words text-sm font-medium">
											GPU {gpu.index}
											{gpu.model ? ` · ${gpu.model}` : ""}
										</p>
										{gpu.uuid ? (
											<p className="break-all font-mono text-xs text-muted-foreground">
												{gpu.uuid}
											</p>
										) : null}
									</div>
									<span className="break-words text-xs text-muted-foreground sm:shrink-0 sm:text-right">
										{gpu.memoryUsed && gpu.memory
											? `${gpu.memoryUsed} / ${gpu.memory}`
											: (gpu.memory ?? "Unknown memory")}
										{gpu.utilization ? ` · ${gpu.utilization} util` : ""}
									</span>
								</div>
							))}
						</div>
					) : null}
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
						<StatusRow
							label="Scheduling Mode"
							value={
								gpuStatus?.gpuSchedulingMode === "uuid"
									? "Per-GPU UUIDs (named resources)"
									: gpuStatus?.gpuSchedulingMode === "count"
										? "GPU Count (discrete resource)"
										: "Not Configured"
							}
							showIcon={false}
						/>
					</div>
					{backups?.length ? (
						<div className="grid gap-2.5 rounded-lg border border-border p-4">
							<span className="app-label">Configuration Backups</span>
							{backups.map((backupDirectory) => (
								<div
									key={backupDirectory}
									className="flex items-center justify-between gap-2"
								>
									<span
										className="truncate font-mono text-xs text-muted-foreground"
										title={backupDirectory}
									>
										{backupDirectory}
									</span>
									<DialogAction
										title="Restore GPU configuration?"
										description={`This restores the Docker daemon and NVIDIA Container Runtime configuration from ${backupDirectory} and restarts Docker.`}
										type="destructive"
										onClick={() => handleRestoreGPU(backupDirectory)}
									>
										<Button
											size="sm"
											variant="outline"
											disabled={
												actionsDisabled ||
												serverId === undefined ||
												isAwaitingRestart
											}
										>
											Restore
										</Button>
									</DialogAction>
								</div>
							))}
						</div>
					) : null}
					{gpuStatus?.errors?.length ? (
						<div className="rounded-lg border border-destructive/40 p-3 text-xs text-destructive">
							Some checks failed: {gpuStatus.errors.join(" • ")}
						</div>
					) : null}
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
		<div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
			<span className="break-words text-sm">{label}</span>
			<div className="flex min-w-0 items-center gap-2">
				{showIcon ? (
					<>
						<span
							className={`break-words text-sm ${isEnabled ? "text-green-600 dark:text-green-500" : "text-destructive"}`}
						>
							{description || (isEnabled ? "Installed" : "Not Installed")}
						</span>
						{isEnabled ? (
							<CheckCircle2 className="size-4 shrink-0 text-green-600 dark:text-green-500" />
						) : (
							<XCircle className="size-4 shrink-0 text-destructive" />
						)}
					</>
				) : (
					<span className="break-words text-sm text-muted-foreground">
						{value}
					</span>
				)}
			</div>
		</div>
	);
}
