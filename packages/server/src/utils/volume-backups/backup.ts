import { randomUUID } from "node:crypto";
import path from "node:path";
import { paths } from "@dokploy/server/constants";
import { findComposeById } from "@dokploy/server/services/compose";
import { findDestinationById } from "@dokploy/server/services/destination";
import type { findVolumeBackupById } from "@dokploy/server/services/volume-backups";
import { quote } from "shell-quote";
import {
	getBackupTimestamp,
	getRcloneFlags,
	getS3CredentialsOptions,
	getUploadRemote,
	normalizeS3Path,
} from "../backups/utils";

interface RestartSafeBackupCommandOptions {
	stopCommand: string;
	backupCommand: string;
	startCommand: string;
	uploadCommand: string;
}

export const createRestartSafeBackupCommand = ({
	stopCommand,
	backupCommand,
	startCommand,
	uploadCommand,
}: RestartSafeBackupCommandOptions) => `
	DOKPLOY_VOLUME_NEEDS_RESTART=0
	DOKPLOY_VOLUME_BACKUP_PID=""
	dokploy_restart_service() {
		if [ "$DOKPLOY_VOLUME_NEEDS_RESTART" -ne 1 ]; then
			return 0
		fi
		DOKPLOY_VOLUME_NEEDS_RESTART=0
		(
			set -e
			${startCommand}
		)
	}
	dokploy_handle_signal() {
		DOKPLOY_SIGNAL_CODE=$1
		trap - HUP INT TERM
		if [ -n "$DOKPLOY_VOLUME_BACKUP_PID" ]; then
			kill -TERM -- -"$DOKPLOY_VOLUME_BACKUP_PID" 2>/dev/null || true
			pkill -TERM -P "$DOKPLOY_VOLUME_BACKUP_PID" 2>/dev/null || true
			kill -TERM "$DOKPLOY_VOLUME_BACKUP_PID" 2>/dev/null || true
			wait "$DOKPLOY_VOLUME_BACKUP_PID" 2>/dev/null || true
		fi
		dokploy_restart_service || true
		exit "$DOKPLOY_SIGNAL_CODE"
	}
	trap 'dokploy_handle_signal 129' HUP
	trap 'dokploy_handle_signal 130' INT
	trap 'dokploy_handle_signal 143' TERM
	${stopCommand}
	DOKPLOY_VOLUME_NEEDS_RESTART=1
	set +e
	set -m 2>/dev/null || true
	(
		${backupCommand}
	) &
	DOKPLOY_VOLUME_BACKUP_PID=$!
	set +m 2>/dev/null || true
	wait "$DOKPLOY_VOLUME_BACKUP_PID"
	DOKPLOY_VOLUME_BACKUP_STATUS=$?
	DOKPLOY_VOLUME_BACKUP_PID=""
	dokploy_restart_service
	DOKPLOY_VOLUME_RESTART_STATUS=$?
	trap - HUP INT TERM
	set -e
	if [ "$DOKPLOY_VOLUME_BACKUP_STATUS" -ne 0 ]; then
		if [ "$DOKPLOY_VOLUME_RESTART_STATUS" -ne 0 ]; then
			echo "Service restart also failed with exit code $DOKPLOY_VOLUME_RESTART_STATUS"
		fi
		exit "$DOKPLOY_VOLUME_BACKUP_STATUS"
	fi
	if [ "$DOKPLOY_VOLUME_RESTART_STATUS" -ne 0 ]; then
		exit "$DOKPLOY_VOLUME_RESTART_STATUS"
	fi
	${uploadCommand}
`;

export const getVolumeServiceAppName = (
	volumeBackup: Awaited<ReturnType<typeof findVolumeBackupById>>,
): string => {
	if (volumeBackup.compose?.appName) {
		return volumeBackup.serviceName
			? `${volumeBackup.compose.appName}_${volumeBackup.serviceName}`
			: volumeBackup.compose.appName;
	}
	const serviceAppName =
		volumeBackup.application?.appName ||
		volumeBackup.postgres?.appName ||
		volumeBackup.mysql?.appName ||
		volumeBackup.mariadb?.appName ||
		volumeBackup.mongo?.appName ||
		volumeBackup.redis?.appName ||
		volumeBackup.libsql?.appName;
	return serviceAppName || volumeBackup.appName;
};

export const backupVolume = async (
	volumeBackup: Awaited<ReturnType<typeof findVolumeBackupById>>,
) => {
	const { serviceType, volumeName, turnOff, prefix } = volumeBackup;
	const destination = await findDestinationById(volumeBackup.destinationId);
	const serverId =
		volumeBackup.application?.serverId || volumeBackup.compose?.serverId;
	const { VOLUME_BACKUPS_PATH, VOLUME_BACKUP_LOCK_PATH } = paths(!!serverId);
	const s3AppName = getVolumeServiceAppName(volumeBackup);
	const backupFileName = `${volumeName}-${getBackupTimestamp()}.tar`;
	const bucketDestination = `${normalizeS3Path(prefix || "")}${s3AppName}/${backupFileName}`;
	const rcloneDestination = getUploadRemote(destination, bucketDestination);
	const rcloneFlags = getRcloneFlags(
		destination,
		rcloneDestination,
		await getS3CredentialsOptions(serverId),
	);
	const volumeBackupPath = path.join(VOLUME_BACKUPS_PATH, volumeBackup.appName);

	const archiveName = `${randomUUID()}.tar`;
	const archivePath = path.join(volumeBackupPath, archiveName);
	const volumePreflight = `
	# docker run -v auto-creates a missing volume, which would upload an empty tar
	if ! docker volume inspect ${quote([volumeName])} >/dev/null; then
		echo ${quote([`Error: volume "${volumeName}" does not exist on this server or could not be inspected. Check the stack volume prefix (e.g. "<appName>_${volumeName}") and confirm the service is on this Swarm node.`])}
		exit 1
	fi
	`;
	const withArchiveCleanup = (command: string) => `
		set -e
		trap ${quote([`rm -f -- ${quote([archivePath])} || true`])} EXIT
		(
			${command}
		)
	`;

	const rcloneCommand = `rclone copyto ${rcloneFlags.join(" ")} ${quote([archivePath, rcloneDestination])}`;

	// GNU tar exits 1 when a file changes while being read, which is expected on a live volume
	const backupCommand = `
	set -e
	echo "Volume name: ${volumeName}"
	echo "Backup file name: ${backupFileName}"
	echo "Turning off volume backup: ${turnOff ? "Yes" : "No"}"
	echo "Starting volume backup" 
	echo ${quote([`Dir: ${volumeBackupPath}`])}
    docker run --rm --init \
  -v ${quote([`${volumeName}:/volume_data`])} \
  -v ${quote([`${volumeBackupPath}:/backup`])} \
  ubuntu \
  bash -c "cd /volume_data && tar cvf /backup/${archiveName} . || [ \\$? -eq 1 ]"
  echo "Volume backup done ✅"
  `;

	const uploadCommand = `
  echo "Starting upload to S3..."
  ${rcloneCommand}
  echo "Upload to S3 done ✅"
  `;

	if (!turnOff) {
		return withArchiveCleanup(`
			${volumePreflight}
			${backupCommand}
			${uploadCommand}
		`);
	}

	const serviceLockId =
		serviceType === "application"
			? volumeBackup.application?.appName
			: `${volumeBackup.compose?.appName}_${volumeBackup.serviceName}`;

	const lockPath = `${VOLUME_BACKUP_LOCK_PATH}-${serviceLockId}`;

	const lockWrapper = (body: string) => `
		set -e

		LOCK_PATH=${quote([lockPath])}

		echo "Waiting for volume backup lock: $LOCK_PATH"

		if command -v flock >/dev/null 2>&1; then
			exec 9>"$LOCK_PATH"
			flock 9
		else
			LOCK_DIR="$LOCK_PATH.dir"
			while ! mkdir "$LOCK_DIR" 2>/dev/null; do
				echo "Waiting for volume backup lock: $LOCK_PATH"
				sleep 5
			done
			trap 'rm -rf "$LOCK_DIR"' EXIT
		fi

		echo "Volume backup lock acquired"

		${volumePreflight}
		${body}

		echo "Volume backup lock released"
	`;

	if (serviceType === "application") {
		return withArchiveCleanup(
			lockWrapper(
				createRestartSafeBackupCommand({
					stopCommand: `
				echo "Stopping application to 0 replicas"
				ACTUAL_REPLICAS=$(docker service inspect ${volumeBackup.application?.appName} --format "{{.Spec.Mode.Replicated.Replicas}}")
				echo "Actual replicas: $ACTUAL_REPLICAS"
				DOKPLOY_VOLUME_NEEDS_RESTART=1
				docker service update --replicas=0 ${volumeBackup.application?.appName}`,
					backupCommand,
					startCommand: `
				if [ -n "\${ACTUAL_REPLICAS:-}" ]; then
					echo "Starting application to $ACTUAL_REPLICAS replicas"
					docker service update --replicas=$ACTUAL_REPLICAS --with-registry-auth ${volumeBackup.application?.appName}
				fi`,
					uploadCommand,
				}),
			),
		);
	}
	if (serviceType === "compose") {
		const compose = await findComposeById(
			volumeBackup.compose?.composeId || "",
		);
		let stopCommand = "";
		let startCommand = "";

		const serviceName = quote([
			`${compose.appName}_${volumeBackup.serviceName}`,
		]);
		const serviceLabel = quote([
			`label=com.docker.compose.service=${volumeBackup.serviceName}`,
		]);

		if (compose.composeType === "stack") {
			stopCommand = `
			echo "Stopping compose to 0 replicas"
			echo ${quote([`Service name: ${compose.appName}_${volumeBackup.serviceName}`])}
            ACTUAL_REPLICAS=$(docker service inspect ${serviceName} --format "{{.Spec.Mode.Replicated.Replicas}}")
            echo "Actual replicas: $ACTUAL_REPLICAS"
            DOKPLOY_VOLUME_NEEDS_RESTART=1
            docker service update --replicas=0 ${serviceName}`;

			startCommand = `
			if [ -n "\${ACTUAL_REPLICAS:-}" ]; then
				echo "Starting compose to $ACTUAL_REPLICAS replicas"
				docker service update --replicas=$ACTUAL_REPLICAS --with-registry-auth ${serviceName}
			fi`;
		} else {
			stopCommand = `
			echo "Stopping compose container"
            ID=$(docker ps -q --filter "label=com.docker.compose.project=${compose.appName}" --filter ${serviceLabel})
            DOKPLOY_VOLUME_NEEDS_RESTART=1
            docker stop $ID`;

			startCommand = `
            if [ -n "\${ID:-}" ]; then
                echo "Starting compose container"
                docker start $ID
				echo "Compose container started"
            fi
			`;
		}
		return withArchiveCleanup(
			lockWrapper(
				createRestartSafeBackupCommand({
					stopCommand,
					backupCommand,
					startCommand,
					uploadCommand,
				}),
			),
		);
	}
};
