import { Link } from "@tanstack/react-router";
import { ServerIcon } from "lucide-react";
import { ServiceTypeIcon } from "~/components/shared/service-type-icon";
import type { RouterOutputs } from "~/utils/api";

export type BackupSchedule =
	RouterOutputs["overview"]["backupSchedules"][number];

export const BACKUP_STATUS = {
	done: { label: "Successful", tone: "success" },
	running: { label: "Running", tone: "warning" },
	error: { label: "Failed", tone: "error" },
	cancelled: { label: "Cancelled", tone: "muted" },
} as const;

const KIND_LABEL = { backup: "Database", volumeBackup: "Volume" };

interface Props {
	backup: Pick<
		BackupSchedule,
		| "kind"
		| "target"
		| "databaseType"
		| "serviceName"
		| "serviceOwnerId"
		| "serviceOwnerType"
		| "projectId"
		| "environmentId"
	>;
	run?: { backup: string; deployment: string };
}

export const BackupService = ({ backup, run }: Props) => {
	const type = backup.databaseType ?? backup.serviceOwnerType;
	const isWebServer = type === "web-server";
	return (
		<div className="flex items-center gap-3">
			{isWebServer ? (
				<ServerIcon className="size-5 shrink-0" />
			) : (
				<ServiceTypeIcon type={type as never} className="size-5 shrink-0" />
			)}
			<div className="flex min-w-0 flex-col gap-0.5">
				<span className="text-sm font-medium">
					{backup.projectId && backup.serviceOwnerId ? (
						<Link
							to="/project/$projectId"
							params={{ projectId: backup.projectId }}
							search={{
								environmentId: backup.environmentId ?? undefined,
								service: backup.serviceOwnerId,
								tab: backup.kind === "backup" ? "backups" : "volume-backups",
								...run,
							}}
							className="after:absolute after:inset-0"
						>
							{backup.serviceName}
						</Link>
					) : isWebServer ? (
						<Link
							to="/settings/$section"
							params={{ section: "server" }}
							search={run}
							className="after:absolute after:inset-0"
						>
							{backup.serviceName}
						</Link>
					) : (
						backup.serviceName
					)}
				</span>
				<span
					title={backup.target}
					className="max-w-40 lg:max-w-72 truncate text-xs text-muted-foreground"
				>
					{KIND_LABEL[backup.kind]} · {backup.target}
				</span>
			</div>
		</div>
	);
};
