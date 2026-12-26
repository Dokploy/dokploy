import {
	AlertTriangle,
	CheckCircle2,
	HardDriveDownload,
	Loader2,
	RefreshCw,
	XCircle,
} from "lucide-react";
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
	AlertDialogTrigger,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { Progress } from "~/components/ui/progress";
import { api } from "~/utils/api";
import { formatBytes } from "../../database/backups/restore-backup";

type ServiceStatus = {
	status: "healthy" | "unhealthy";
	message?: string;
};

type HealthResult = {
	postgres: ServiceStatus;
	traefik: ServiceStatus;
};

type ModalState = "idle" | "checking" | "results" | "pulling" | "updating";

type PullProgress = {
	status: string;
	downloadedBytes: number;
	totalBytes: number;
	layersDone: number;
	layersTotal: number;
};

const ServiceStatusItem = ({
	name,
	service,
}: {
	name: string;
	service: ServiceStatus;
}) => (
	<div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
		<span className="text-sm font-medium text-foreground">{name}</span>
		{service.status === "healthy" ? (
			<span className="flex items-center gap-1.5 text-sm text-green-600 dark:text-green-500">
				<CheckCircle2 className="size-3.5" />
				Healthy
			</span>
		) : (
			<span className="flex min-w-0 items-center gap-1.5 text-sm text-destructive">
				<XCircle className="size-3.5 shrink-0" />
				<span className="truncate">{service.message || "Unhealthy"}</span>
			</span>
		)}
	</div>
);

const WarningNote = ({ children }: { children: React.ReactNode }) => (
	<div className="flex items-start gap-2.5 rounded-lg border border-yellow-600/30 bg-yellow-600/10 p-3 text-sm text-yellow-600 dark:border-yellow-500/30 dark:bg-yellow-500/10 dark:text-yellow-500">
		<AlertTriangle className="mt-0.5 size-4 shrink-0" />
		{children}
	</div>
);

export const UpdateWebServer = ({
	buttonClassName,
	latestVersion,
}: {
	buttonClassName?: string;
	latestVersion?: string;
}) => {
	const [modalState, setModalState] = useState<ModalState>("idle");
	const [open, setOpen] = useState(false);
	const [healthResult, setHealthResult] = useState<HealthResult | null>(null);
	const [pullProgress, setPullProgress] = useState<PullProgress | null>(null);

	const { mutateAsync: updateServer } = api.settings.updateServer.useMutation();
	const { refetch: checkHealth } =
		api.settings.checkInfrastructureHealth.useQuery(undefined, {
			enabled: false,
		});

	const handleVerify = async () => {
		setModalState("checking");
		setHealthResult(null);

		try {
			const result = await checkHealth();
			if (result.data) {
				setHealthResult(result.data);
			}
		} catch {
			// checkHealth failed entirely
		}
		setModalState("results");
	};

	const allHealthy =
		healthResult &&
		healthResult.postgres.status === "healthy" &&
		healthResult.traefik.status === "healthy";

	const checkIsUpdateFinished = async () => {
		try {
			const response = await fetch("/api/health");
			if (!response.ok) {
				throw new Error("Health check failed");
			}

			toast.success(
				"The server has been updated. The page will be reloaded to reflect the changes...",
			);

			setTimeout(() => {
				window.location.reload();
			}, 2000);
		} catch {
			await new Promise((resolve) => setTimeout(resolve, 2000));
			void checkIsUpdateFinished();
		}
	};

	const failUpdate = (error: unknown) => {
		setModalState("results");
		setPullProgress(null);
		console.error("Error updating server:", error);
		const message =
			error instanceof Error && error.message
				? error.message
				: "An error occurred while updating the server, please try again.";
		toast.error(message);
	};

	const replaceServer = async () => {
		try {
			setModalState("updating");
			await updateServer();

			await new Promise((resolve) => setTimeout(resolve, 8000));

			await checkIsUpdateFinished();
		} catch (error) {
			failUpdate(error);
		}
	};

	api.settings.pullUpdateImage.useSubscription(undefined, {
		enabled: modalState === "pulling",
		onData(event) {
			if (event.type === "progress") {
				setPullProgress(event.progress);
			} else if (event.type === "error") {
				failUpdate(new Error(event.message));
			} else {
				void replaceServer();
			}
		},
		onError(error) {
			failUpdate(error);
		},
	});

	const handleConfirm = () => {
		setPullProgress(null);
		setModalState("pulling");
	};

	const pullPercent =
		pullProgress && pullProgress.totalBytes > 0
			? Math.round(
					(pullProgress.downloadedBytes / pullProgress.totalBytes) * 100,
				)
			: 0;

	const handleClose = () => {
		if (modalState !== "updating" && modalState !== "pulling") {
			setOpen(false);
			setModalState("idle");
			setHealthResult(null);
		}
	};

	return (
		<AlertDialog open={open}>
			<AlertDialogTrigger asChild>
				<Button className={buttonClassName} onClick={() => setOpen(true)}>
					<HardDriveDownload className="size-4" />
					{latestVersion ? `Update to ${latestVersion}` : "Update Server"}
				</Button>
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>
						{modalState === "idle" && "Update the web server?"}
						{modalState === "checking" && "Verifying services"}
						{modalState === "results" &&
							(allHealthy ? "Ready to update" : "Service issues detected")}
						{modalState === "pulling" && "Downloading new version"}
						{modalState === "updating" && "Restarting Dokploy"}
					</AlertDialogTitle>
					<AlertDialogDescription asChild>
						<div className="flex flex-col gap-3">
							{modalState === "idle" && (
								<>
									<span>
										The panel will be unavailable while the update runs and the
										page reloads once it finishes.
									</span>
									<span>
										We recommend verifying that PostgreSQL and Traefik are
										running first.
									</span>
								</>
							)}

							{modalState === "checking" && (
								<span className="flex items-center gap-2">
									<Loader2 className="size-4 animate-spin" />
									Checking PostgreSQL and Traefik…
								</span>
							)}

							{modalState === "results" && healthResult && (
								<>
									<div className="divide-y divide-border rounded-lg border border-border bg-card">
										<ServiceStatusItem
											name="PostgreSQL"
											service={healthResult.postgres}
										/>
										<ServiceStatusItem
											name="Traefik"
											service={healthResult.traefik}
										/>
									</div>
									{allHealthy ? (
										<span>All services are running. You can proceed.</span>
									) : (
										<WarningNote>
											Some services are not healthy. You can still proceed with
											the update.
										</WarningNote>
									)}
								</>
							)}

							{modalState === "results" && !healthResult && (
								<WarningNote>
									Could not verify services. You can still proceed with the
									update.
								</WarningNote>
							)}

							{modalState === "pulling" && (
								<>
									<span>
										The panel keeps working while the new image downloads. It
										only restarts once the download finishes.
									</span>
									<div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3.5">
										<div className="flex items-center justify-between gap-3 text-sm">
											<span className="flex items-center gap-2 text-foreground">
												<Loader2 className="size-3.5 animate-spin" />
												{pullProgress?.status ?? "Starting download"}
											</span>
											<span className="tabular-nums text-foreground">
												{pullPercent}%
											</span>
										</div>
										<Progress value={pullPercent} className="h-1.5" />
										{pullProgress && pullProgress.totalBytes > 0 && (
											<div className="flex items-center justify-between text-xs tabular-nums text-muted-foreground">
												<span>
													{formatBytes(pullProgress.downloadedBytes)} of{" "}
													{formatBytes(pullProgress.totalBytes)}
												</span>
												<span>
													{pullProgress.layersDone}/{pullProgress.layersTotal}{" "}
													layers
												</span>
											</div>
										)}
									</div>
								</>
							)}

							{modalState === "updating" && (
								<>
									<span className="flex items-center gap-2 text-foreground">
										<Loader2 className="size-4 animate-spin" />
										Waiting for the new version to come online…
									</span>
									<span>
										Keep this tab open. The page will reload automatically.
									</span>
								</>
							)}
						</div>
					</AlertDialogDescription>
				</AlertDialogHeader>
				{(modalState === "idle" || modalState === "results") && (
					<AlertDialogFooter>
						<AlertDialogCancel onClick={handleClose}>Cancel</AlertDialogCancel>
						<Button variant="outline" onClick={handleVerify}>
							<RefreshCw className="size-4" />
							{modalState === "idle" ? "Verify status" : "Re-check"}
						</Button>
						<AlertDialogAction onClick={handleConfirm}>
							{modalState === "results" && !allHealthy
								? "Update anyway"
								: "Update"}
						</AlertDialogAction>
					</AlertDialogFooter>
				)}
			</AlertDialogContent>
		</AlertDialog>
	);
};
