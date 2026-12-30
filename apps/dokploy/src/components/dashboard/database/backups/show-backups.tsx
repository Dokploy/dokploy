import { Link } from "@tanstack/react-router";
import {
	ClipboardList,
	DatabaseBackup,
	Play,
	Plus,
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
import type { ServiceType } from "../../application/advanced/show-resources";
import { ShowDeploymentsModal } from "../../application/deployments/show-deployments-modal";
import { BackupLog } from "./backup-log";
import { HandleBackup } from "./handle-backup";
import { RestoreBackup } from "./restore-backup";
import { ShowBackupFiles } from "./show-backup-files";

interface Props {
	id: string;
	databaseType?: Exclude<ServiceType, "application" | "redis"> | "web-server";
	backupType?: "database" | "compose";
}
export const ShowBackups = ({
	id,
	databaseType,
	backupType = "database",
}: Props) => {
	const [activeManualBackup, setActiveManualBackup] = useState<
		string | undefined
	>();
	const queryMap =
		backupType === "database"
			? {
					mariadb: () =>
						api.mariadb.one.useQuery({ mariadbId: id }, { enabled: !!id }),
					mongo: () =>
						api.mongo.one.useQuery({ mongoId: id }, { enabled: !!id }),
					mysql: () =>
						api.mysql.one.useQuery({ mysqlId: id }, { enabled: !!id }),
					postgres: () =>
						api.postgres.one.useQuery({ postgresId: id }, { enabled: !!id }),
					libsql: () =>
						api.libsql.one.useQuery({ libsqlId: id }, { enabled: !!id }),
					"web-server": () => api.user.getBackups.useQuery(),
				}
			: {
					compose: () =>
						api.compose.one.useQuery({ composeId: id }, { enabled: !!id }),
				};
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data } = api.destination.backupOptions.useQuery();
	const key = backupType === "database" ? databaseType : "compose";
	const query = queryMap[key as keyof typeof queryMap];
	const { data: postgres, refetch } = query
		? query()
		: api.mongo.one.useQuery({ mongoId: id }, { enabled: !!id });

	const mutationMap =
		backupType === "database"
			? {
					mariadb: api.backup.manualBackupMariadb.useMutation(),
					mongo: api.backup.manualBackupMongo.useMutation(),
					mysql: api.backup.manualBackupMySql.useMutation(),
					postgres: api.backup.manualBackupPostgres.useMutation(),
					libsql: api.backup.manualBackupLibsql.useMutation(),
					"web-server": api.backup.manualBackupWebServer.useMutation(),
				}
			: {
					compose: api.backup.manualBackupCompose.useMutation(),
				};

	const mutation = mutationMap[key as keyof typeof mutationMap];

	const { mutateAsync: manualBackup, isPending: isManualBackup } = mutation
		? mutation
		: api.backup.manualBackupMongo.useMutation();

	const { mutateAsync: deleteBackup, isPending: isRemoving } =
		api.backup.remove.useMutation();

	const serverId =
		postgres && "serverId" in postgres ? postgres.serverId : undefined;
	const actions = (
		<div className="flex items-center gap-2">
			{permissions?.backup.restore && (
				<RestoreBackup
					id={id}
					databaseType={databaseType}
					backupType={backupType}
					serverId={serverId}
					defaultDatabase={
						postgres && "databaseName" in postgres
							? postgres.databaseName
							: undefined
					}
				/>
			)}
			{(databaseType !== "web-server" || !postgres?.backups?.length) &&
				permissions?.backup.create && (
					<HandleBackup
						id={id}
						databaseType={databaseType}
						defaultDatabase={
							postgres && "databaseName" in postgres
								? postgres.databaseName
								: undefined
						}
						backupType={backupType}
						refetch={refetch}
					/>
				)}
		</div>
	);

	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between gap-4">
				<CardTitle>Backups</CardTitle>
				{!!postgres?.backups?.length && actions}
			</CardHeader>
			<CardContent>
				{postgres && (
					<BackupLog type="backup" serverId={serverId || undefined} />
				)}
				{data?.length === 0 ? (
					<div className="flex items-center justify-between gap-3">
						<p className="text-sm text-muted-foreground">
							Backups need an S3 destination.
						</p>
						<Button asChild size="sm" variant="outline">
							<Link
								to="/settings/$section"
								params={{ section: "destinations" }}
							>
								<Plus />
								Add destination
							</Link>
						</Button>
					</div>
				) : !postgres ? (
					<ListLoader rows={2} />
				) : !postgres.backups.length ? (
					<EmptyState
						icon={DatabaseBackup}
						title="No backups"
						description="Back up this database to S3 on a schedule."
						action={actions}
					/>
				) : (
					<RowList>
						{postgres.backups.map((backup) => {
							const meta = [
								backup.backupType === "compose" ? backup.databaseType : null,
								backup.backupType === "compose" ? backup.database : null,
								backup.schedule,
								backup.destination.name,
								backup.keepLatestCount
									? `keep ${backup.keepLatestCount}`
									: null,
							].filter(Boolean);
							return (
								<Row
									key={backup.backupId}
									dimmed={!backup.enabled}
									title={
										<span className="truncate">
											{backup.backupType === "compose"
												? backup.serviceName
												: backup.customName || backup.database}
										</span>
									}
									meta={<span className="font-mono">{meta.join(" · ")}</span>}
									status={!backup.enabled && <StatusPill>Paused</StatusPill>}
									actions={
										<>
											<ShowDeploymentsModal
												id={backup.backupId}
												type="backup"
												serverId={serverId || undefined}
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
											{permissions?.backup.create && (
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-muted-foreground"
													aria-label="Run now"
													isLoading={
														isManualBackup &&
														activeManualBackup === backup.backupId
													}
													onClick={async () => {
														setActiveManualBackup(backup.backupId);
														await manualBackup({ backupId: backup.backupId })
															.then(() => {
																toast.success("Backup completed");
															})
															.catch(() => {
																toast.error("Error creating the backup");
															});
														setActiveManualBackup(undefined);
													}}
												>
													<Play className="size-3.5" />
												</Button>
											)}
											<ShowBackupFiles backupId={backup.backupId} />
											{permissions?.backup.update && (
												<HandleBackup
													backupType={backup.backupType}
													backupId={backup.backupId}
													databaseType={backup.databaseType}
													refetch={refetch}
												/>
											)}
											{permissions?.backup.delete && (
												<DialogAction
													title="Delete backup"
													description="The schedule is removed. Files already in S3 are kept."
													type="destructive"
													onClick={async () => {
														await deleteBackup({ backupId: backup.backupId })
															.then(() => {
																refetch();
																toast.success("Backup deleted");
															})
															.catch(() => {
																toast.error("Error deleting backup");
															});
													}}
												>
													<Button
														variant="ghost"
														size="icon-sm"
														className="text-muted-foreground hover:text-destructive"
														aria-label="Delete"
														isLoading={isRemoving}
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
