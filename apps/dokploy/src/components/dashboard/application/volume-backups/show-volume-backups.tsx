import {
	ClipboardList,
	DatabaseBackup,
	Loader2,
	Play,
	Trash2,
} from "lucide-react";
import { useState } from "react";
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
import { BackupLog } from "../../database/backups/backup-log";
import { ShowDeploymentsModal } from "../deployments/show-deployments-modal";
import { HandleVolumeBackups } from "./handle-volume-backups";
import { RestoreVolumeBackups } from "./restore-volume-backups";

interface Props {
	id: string;
	type?: "application" | "compose";
	serverId?: string;
}

export const ShowVolumeBackups = ({
	id,
	type = "application",
	serverId,
}: Props) => {
	const [runningBackups, setRunningBackups] = useState<Set<string>>(new Set());
	const {
		data: volumeBackups,
		isLoading: isLoadingVolumeBackups,
		refetch: refetchVolumeBackups,
	} = api.volumeBackups.list.useQuery(
		{
			id: id || "",
			volumeBackupType: type,
		},
		{
			enabled: !!id,
		},
	);
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { mutateAsync: deleteVolumeBackup, isPending: isDeleting } =
		api.volumeBackups.delete.useMutation();
	const { mutateAsync: runManually } =
		api.volumeBackups.runManually.useMutation();

	const handleRunManually = async (volumeBackupId: string) => {
		setRunningBackups((prev) => new Set(prev).add(volumeBackupId));
		try {
			await runManually({ volumeBackupId });
			toast.success("Volume backup run successfully");
			await refetchVolumeBackups();
		} catch {
			toast.error("Error running volume backup");
		} finally {
			setRunningBackups((prev) => {
				const newSet = new Set(prev);
				newSet.delete(volumeBackupId);
				return newSet;
			});
		}
	};

	const actions = (
		<div className="flex items-center gap-2">
			{permissions?.volumeBackup.restore && (
				<RestoreVolumeBackups id={id} type={type} serverId={serverId} />
			)}
			{permissions?.volumeBackup.create && (
				<HandleVolumeBackups id={id} volumeBackupType={type} />
			)}
		</div>
	);

	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between gap-4">
				<CardTitle>Volume backups</CardTitle>
				{!!volumeBackups?.length && actions}
			</CardHeader>
			<CardContent>
				<BackupLog type="volumeBackup" serverId={serverId} />
				{isLoadingVolumeBackups ? (
					<ListLoader rows={2} />
				) : !volumeBackups?.length ? (
					<EmptyState
						icon={DatabaseBackup}
						title="No volume backups"
						description="Back up a volume to S3 on a schedule."
						action={actions}
					/>
				) : (
					<RowList>
						{volumeBackups.map((volumeBackup) => {
							const backupServerId =
								volumeBackup.application?.serverId ||
								volumeBackup.postgres?.serverId ||
								volumeBackup.mysql?.serverId ||
								volumeBackup.mariadb?.serverId ||
								volumeBackup.mongo?.serverId ||
								volumeBackup.redis?.serverId ||
								volumeBackup.compose?.serverId;
							const isRunning = runningBackups.has(volumeBackup.volumeBackupId);
							const meta = [
								volumeBackup.volumeName,
								volumeBackup.cronExpression,
								volumeBackup.keepLatestCount
									? `keep ${volumeBackup.keepLatestCount}`
									: null,
								volumeBackup.turnOff ? "stops service" : null,
							].filter(Boolean);
							return (
								<Row
									key={volumeBackup.volumeBackupId}
									dimmed={!volumeBackup.enabled}
									title={<span className="truncate">{volumeBackup.name}</span>}
									meta={<span className="font-mono">{meta.join(" · ")}</span>}
									status={
										!volumeBackup.enabled && <StatusPill>Paused</StatusPill>
									}
									actions={
										<>
											<ShowDeploymentsModal
												id={volumeBackup.volumeBackupId}
												type="volumeBackup"
												serverId={backupServerId || undefined}
											>
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-muted-foreground"
													aria-label="Runs"
												>
													<ClipboardList className="size-3.5" />
												</Button>
											</ShowDeploymentsModal>
											{permissions?.volumeBackup.create && (
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-muted-foreground"
													aria-label="Run now"
													disabled={isRunning}
													onClick={() =>
														handleRunManually(volumeBackup.volumeBackupId)
													}
												>
													{isRunning ? (
														<Loader2 className="size-3.5 animate-spin" />
													) : (
														<Play className="size-3.5" />
													)}
												</Button>
											)}
											{permissions?.volumeBackup.update && (
												<HandleVolumeBackups
													volumeBackupId={volumeBackup.volumeBackupId}
													id={id}
													volumeBackupType={type}
												/>
											)}
											{permissions?.volumeBackup.delete && (
												<DialogAction
													title="Delete volume backup"
													description={`${volumeBackup.name} will stop running. Existing backups are kept.`}
													type="destructive"
													onClick={async () => {
														await deleteVolumeBackup({
															volumeBackupId: volumeBackup.volumeBackupId,
														})
															.then(() => {
																utils.volumeBackups.list.invalidate({
																	id,
																	volumeBackupType: type,
																});
																toast.success("Volume backup deleted");
															})
															.catch(() => {
																toast.error("Error deleting volume backup");
															});
													}}
												>
													<Button
														variant="ghost"
														size="icon-sm"
														className="text-muted-foreground hover:text-destructive"
														aria-label="Delete"
														isLoading={isDeleting}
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
