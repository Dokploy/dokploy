import { createCipheriv, randomBytes } from "node:crypto";
import { isEncrypted } from "@dokploy/server/lib/encryption";
import { logger } from "@dokploy/server/lib/logger";
import {
	type BackupSchedule,
	findBackupById,
} from "@dokploy/server/services/backup";
import type { Destination } from "@dokploy/server/services/destination";
import { TRPCError } from "@trpc/server";
import { scheduledJobs } from "node-schedule";
import { quote } from "shell-quote";
import { scheduleSafeJob } from "../crons/safe-job";
import { ExecError } from "../process/ExecError";
import { keepLatestNBackups } from ".";
import { runComposeBackup } from "./compose";
import { runLibsqlBackup } from "./libsql";
import { runMariadbBackup } from "./mariadb";
import { runMongoBackup } from "./mongo";
import { runMySqlBackup } from "./mysql";
import { runPostgresBackup } from "./postgres";
import { redactRcloneCredentials } from "./redact";
import { runWebServerBackup } from "./web-server";

export const scheduleBackup = ({ backupId, schedule }: BackupSchedule) => {
	scheduleSafeJob(backupId, schedule, async () => {
		const backup = await findBackupById(backupId).catch((error) => {
			// Deleting a service cascades to its backup rows but leaves this
			// in-memory job behind.
			if (error instanceof TRPCError && error.code === "NOT_FOUND") {
				logger.warn(
					{ backupId },
					"Backup no longer exists, cancelling its orphaned schedule",
				);
				removeScheduleBackup(backupId);
				return null;
			}
			throw error;
		});
		if (!backup) return;
		const { databaseType, postgres, mysql, mongo, mariadb, libsql, compose } =
			backup;
		if (backup.backupType === "database") {
			if (databaseType === "postgres" && postgres) {
				await runPostgresBackup(postgres, backup);
				await keepLatestNBackups(backup, postgres.serverId);
			} else if (databaseType === "mysql" && mysql) {
				await runMySqlBackup(mysql, backup);
				await keepLatestNBackups(backup, mysql.serverId);
			} else if (databaseType === "mongo" && mongo) {
				await runMongoBackup(mongo, backup);
				await keepLatestNBackups(backup, mongo.serverId);
			} else if (databaseType === "mariadb" && mariadb) {
				await runMariadbBackup(mariadb, backup);
				await keepLatestNBackups(backup, mariadb.serverId);
			} else if (databaseType === "libsql" && libsql) {
				await runLibsqlBackup(libsql, backup);
				await keepLatestNBackups(backup, libsql.serverId);
			} else if (databaseType === "web-server") {
				await runWebServerBackup(backup);
				await keepLatestNBackups(backup);
			}
		} else if (backup.backupType === "compose" && compose) {
			await runComposeBackup(compose, backup);
			await keepLatestNBackups(backup, compose.serverId);
		}
	});
};

export const removeScheduleBackup = (backupId: string) => {
	const currentJob = scheduledJobs[backupId];
	currentJob?.cancel();
};

// Local exec puts stderr in error.message, remote exec keeps it apart; the
// backup script writes the reason a backup failed to stderr.
export const getBackupErrorMessage = (error: unknown) => {
	if (!(error instanceof Error) || !error.message) {
		return "Error message not provided";
	}
	const stderr = error instanceof ExecError ? error.stderr?.trim() : "";
	return stderr && !error.message.includes(stderr)
		? `${error.message}: ${stderr}`
		: error.message;
};

export const getBackupTimestamp = () =>
	new Date().toISOString().replace(/[:.]/g, "-");

export const getBackupFileName = (
	customName: string | null | undefined,
	extension: string,
	fixedPrefix?: string,
) =>
	`${[fixedPrefix, customName, getBackupTimestamp()].filter(Boolean).join("-")}.${extension}`;

// files start with the backup's appName; older ones only with the timestamp or custom name
export const getBackupFilesInclude = (backup: BackupSchedule) => {
	if (backup.databaseType === "web-server") return "{*.zip,*.zip.bin}";
	const date = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9][T_]*";
	const legacy = backup.customName
		? `${date},${backup.customName}-${date}`
		: date;
	return `{${backup.appName}-*,${legacy}}.{sql.gz,bson.gz,sql.gz.bin,bson.gz.bin}`;
};

export const normalizeS3Path = (prefix: string) => {
	// Trim whitespace and remove leading/trailing slashes
	const normalizedPrefix = prefix.trim().replace(/^\/+|\/+$/g, "");
	// Return empty string if prefix is empty, otherwise append trailing slash
	return normalizedPrefix ? `${normalizedPrefix}/` : "";
};

export const getS3Credentials = (destination: Destination) => {
	const { accessKey, secretAccessKey, region, endpoint, provider } =
		destination;
	const rcloneFlags = [
		`--s3-access-key-id=${quote([accessKey])}`,
		`--s3-secret-access-key=${quote([secretAccessKey])}`,
		`--s3-region=${quote([region])}`,
		`--s3-endpoint=${quote([endpoint])}`,
		"--s3-no-check-bucket",
		"--s3-force-path-style",
	];

	if (provider) {
		rcloneFlags.unshift(`--s3-provider=${quote([provider])}`);
	}

	if (destination.additionalFlags?.length) {
		rcloneFlags.push(...destination.additionalFlags);
	}

	return rcloneFlags;
};

const RCLONE_OBSCURE_KEY = Buffer.from(
	"9c935b48730a554d6bfd7c63c886a92bd390198eb8128afbf4de162b8b95f638",
	"hex",
);

export const getRcloneFlags = (destination: Destination, remote: string) => {
	if (!remote.startsWith(":crypt:")) return getS3Credentials(destination);
	if (!destination.encryptionKey) {
		throw new Error("The destination has no encryption key");
	}
	if (isEncrypted(destination.encryptionKey)) {
		throw new Error("The destination encryption key could not be decrypted");
	}
	const iv = randomBytes(16);
	const cipher = createCipheriv("aes-256-ctr", RCLONE_OBSCURE_KEY, iv);
	const password = Buffer.concat([
		iv,
		cipher.update(destination.encryptionKey),
		cipher.final(),
	]).toString("base64url");
	return [
		...getS3Credentials(destination),
		`--crypt-remote=${quote([`:s3:${destination.bucket}`])}`,
		`--crypt-password=${quote([password])}`,
		"--crypt-filename-encryption=off",
	];
};

export const getUploadRemote = (
	destination: Destination,
	objectPath: string,
) =>
	destination.encryptionEnabled
		? `:crypt:${objectPath}`
		: `:s3:${destination.bucket}/${objectPath}`;

export const getDownloadRemote = (
	destination: Destination,
	objectPath: string,
) => {
	if (!objectPath.endsWith(".bin")) {
		return `:s3:${destination.bucket}/${objectPath}`;
	}
	if (!destination.encryptionKey) {
		throw new Error(
			"This backup is encrypted and the destination has no encryption key",
		);
	}
	return `:crypt:${objectPath.replace(/\.bin$/, "")}`;
};

// User-controlled values (database name, user, password) are passed to the
// container as environment variables via `docker exec -e VAR=<escaped>` and
// referenced as "$VAR" inside the inner shell, so they never appear in the
// inner command text. The -e value is escaped for the outer shell with
// shell-quote; the inner script is single-quoted and reads the env vars.
export const getPostgresBackupCommand = (
	database: string,
	databaseUser: string,
) => {
	return `docker exec -e DB_NAME=${quote([database])} -e DB_USER=${quote([databaseUser])} -i $CONTAINER_ID bash -c 'set -o pipefail; pg_dump -Fc --no-acl --no-owner -h localhost -U "$DB_USER" --no-password "$DB_NAME" | gzip'`;
};

export const getMariadbBackupCommand = (
	database: string,
	databaseUser: string,
	databasePassword: string,
) => {
	return `docker exec -e DB_NAME=${quote([database])} -e DB_USER=${quote([databaseUser])} -e DB_PASS=${quote([databasePassword])} -i $CONTAINER_ID bash -c 'set -o pipefail; mariadb-dump --user="$DB_USER" --password="$DB_PASS" --single-transaction --quick --databases "$DB_NAME" | gzip'`;
};

export const getMysqlBackupCommand = (
	database: string,
	databasePassword: string,
) => {
	// A quote in the name breaks mysqldump --routines/--events; fall back to a plain dump.
	const hasQuote = database.includes("'") || database.includes('"');
	const storedObjects = hasQuote ? "" : " --routines --events";
	return `docker exec -e DB_NAME=${quote([database])} -e DB_PASS=${quote([databasePassword])} -i $CONTAINER_ID bash -c 'set -o pipefail; mysqldump --default-character-set=utf8mb4 -u root --password="$DB_PASS" --single-transaction --no-tablespaces --quick${storedObjects} "$DB_NAME" | gzip'`;
};

export const getMongoBackupCommand = (
	database: string,
	databaseUser: string,
	databasePassword: string,
) => {
	return `docker exec -e DB_NAME=${quote([database])} -e DB_USER=${quote([databaseUser])} -e DB_PASS=${quote([databasePassword])} -i $CONTAINER_ID bash -c 'set -o pipefail; mongodump -d "$DB_NAME" -u "$DB_USER" -p "$DB_PASS" --archive --authenticationDatabase admin --gzip'`;
};

export const getLibsqlBackupCommand = (database: string) => {
	return `docker exec -e DB_NAME=${quote([database])} -i $CONTAINER_ID bash -c 'set -o pipefail; tar cf - -C /var/lib/sqld "$DB_NAME" | gzip'`;
};

export const getServiceContainerCommand = (appName: string) => {
	return `docker ps -q --filter "status=running" --filter "label=com.docker.swarm.service.name=${appName}" | head -n 1`;
};

export const getComposeContainerCommand = (
	appName: string,
	serviceName: string,
	composeType: "stack" | "docker-compose" | undefined,
) => {
	if (composeType === "stack") {
		return `docker ps -q --filter "status=running" --filter ${quote([`label=com.docker.stack.namespace=${appName}`])} --filter ${quote([`label=com.docker.swarm.service.name=${appName}_${serviceName}`])} | head -n 1`;
	}
	return `docker ps -q --filter "status=running" --filter ${quote([`label=com.docker.compose.project=${appName}`])} --filter ${quote([`label=com.docker.compose.service=${serviceName}`])} | head -n 1`;
};

const getContainerSearchCommand = (backup: BackupSchedule) => {
	const {
		backupType,
		postgres,
		mysql,
		mariadb,
		mongo,
		libsql,
		compose,
		serviceName,
	} = backup;

	if (backupType === "database") {
		const appName =
			postgres?.appName ||
			mysql?.appName ||
			mariadb?.appName ||
			mongo?.appName ||
			libsql?.appName;
		return getServiceContainerCommand(appName || "");
	}
	if (backupType === "compose") {
		const { appName, composeType } = compose || {};
		return getComposeContainerCommand(
			appName || "",
			serviceName || "",
			composeType,
		);
	}
};

const getSwarmServiceName = (backup: BackupSchedule) => {
	const { backupType, compose, serviceName } = backup;
	if (backupType === "database") {
		return (
			backup.postgres?.appName ||
			backup.mysql?.appName ||
			backup.mariadb?.appName ||
			backup.mongo?.appName ||
			backup.libsql?.appName ||
			null
		);
	}
	if (backupType === "compose" && compose?.composeType === "stack") {
		return `${compose.appName}_${serviceName}`;
	}
	return null;
};

// Sets $REASON so the failure says why there is no container: a service that
// is scaled to 0 or was removed keeps its backup schedule.
const getContainerNotFoundReason = (backup: BackupSchedule) => {
	const service = getSwarmServiceName(backup);
	if (!service) {
		return 'REASON="No running container found for the service";';
	}
	return `SERVICE=${quote([service])};
		if ! REPLICAS=$(docker service inspect --format '{{if .Spec.Mode.Replicated}}{{.Spec.Mode.Replicated.Replicas}}{{end}}' "$SERVICE" 2>/dev/null); then
			REASON="Service $SERVICE does not exist; delete this backup or recreate the service";
		elif [ "$REPLICAS" = "0" ]; then
			REASON="Service $SERVICE is scaled to 0, there is no container to back up";
		else
			REASON="Service $SERVICE has no running container";
		fi;`;
};

export const generateBackupCommand = (backup: BackupSchedule) => {
	const { backupType, databaseType } = backup;
	switch (databaseType) {
		case "postgres": {
			const postgres = backup.postgres;
			if (backupType === "database" && postgres) {
				return getPostgresBackupCommand(backup.database, postgres.databaseUser);
			}
			if (backupType === "compose" && backup.metadata?.postgres) {
				return getPostgresBackupCommand(
					backup.database,
					backup.metadata.postgres.databaseUser,
				);
			}
			break;
		}
		case "mysql": {
			const mysql = backup.mysql;
			if (backupType === "database" && mysql) {
				return getMysqlBackupCommand(
					backup.database,
					mysql.databaseRootPassword,
				);
			}
			if (backupType === "compose" && backup.metadata?.mysql) {
				return getMysqlBackupCommand(
					backup.database,
					backup.metadata?.mysql?.databaseRootPassword || "",
				);
			}
			break;
		}
		case "mariadb": {
			const mariadb = backup.mariadb;
			if (backupType === "database" && mariadb) {
				return getMariadbBackupCommand(
					backup.database,
					mariadb.databaseUser,
					mariadb.databasePassword,
				);
			}
			if (backupType === "compose" && backup.metadata?.mariadb) {
				return getMariadbBackupCommand(
					backup.database,
					backup.metadata.mariadb.databaseUser,
					backup.metadata.mariadb.databasePassword,
				);
			}
			break;
		}
		case "mongo": {
			const mongo = backup.mongo;
			if (backupType === "database" && mongo) {
				return getMongoBackupCommand(
					backup.database,
					mongo.databaseUser,
					mongo.databasePassword,
				);
			}
			if (backupType === "compose" && backup.metadata?.mongo) {
				return getMongoBackupCommand(
					backup.database,
					backup.metadata.mongo.databaseUser,
					backup.metadata.mongo.databasePassword,
				);
			}
			break;
		}
		case "libsql": {
			if (backupType === "database") {
				return getLibsqlBackupCommand(backup.database);
			}
			break;
		}
		default:
			throw new Error(`Database type not supported: ${databaseType}`);
	}

	return null;
};

export const getBackupCommand = (
	backup: BackupSchedule,
	rcloneFlags: string[],
	rcloneDestination: string,
	logPath: string,
) => {
	const containerSearch = getContainerSearchCommand(backup);
	const backupCommand = generateBackupCommand(backup);
	const rcloneCommand = `rclone rcat ${rcloneFlags.join(" ")} ${quote([rcloneDestination])}`;
	const rcloneDeleteCommand = `rclone deletefile ${rcloneFlags.join(" ")} ${quote([rcloneDestination])}`;

	logger.info(
		{
			containerSearch,
			rcloneCommand: redactRcloneCredentials(rcloneCommand),
			logPath,
		},
		`Executing backup command: ${backup.databaseType} ${backup.backupType}`,
	);

	// the script uses bash features (set -o pipefail, [[ ]]) and execAsyncRemote hands it to the
	// SSH user's login shell, which can be dash and rejects them; run it under an explicit bash
	const script = `
	set -eo pipefail;
	echo "[$(date)] Starting backup process..." >> ${logPath};
	echo "[$(date)] Executing backup command..." >> ${logPath};
	CONTAINER_ID=$(${containerSearch});

	if [ -z "$CONTAINER_ID" ]; then
		${getContainerNotFoundReason(backup)}
		echo "[$(date)] ❌ Error: Container not found. $REASON" >> ${logPath};
		echo "$REASON" >&2;
		exit 1;
	fi;

	echo "[$(date)] Container Up: $CONTAINER_ID" >> ${logPath};
	echo "[$(date)] Starting backup and upload to S3..." >> ${logPath};

	UPLOAD_OUTPUT=$({ ${backupCommand} | ${rcloneCommand}; } 2>&1 >/dev/null) || {
		echo "[$(date)] ❌ Error: Backup failed" >> ${logPath};
		echo "Error: $UPLOAD_OUTPUT" >> ${logPath};
		${rcloneDeleteCommand} >/dev/null 2>&1 || true;
		exit 1;
	};

	echo "[$(date)] ✅ Backup uploaded to S3 successfully" >> ${logPath};
	echo "Backup done ✅" >> ${logPath};
	`;

	return `bash -c ${quote([script])}`;
};

const getServiceAppName = (backup: BackupSchedule) => {
	if (backup.compose?.appName) {
		return backup.serviceName
			? `${backup.compose.appName}_${backup.serviceName}`
			: backup.compose.appName;
	}
	return (
		backup.postgres?.appName ||
		backup.mysql?.appName ||
		backup.mariadb?.appName ||
		backup.mongo?.appName ||
		backup.libsql?.appName ||
		backup.appName
	);
};

// the prefix is the top folder, each service keeps its own folder inside it
export const getBackupFolder = (backup: BackupSchedule) =>
	`${normalizeS3Path(backup.prefix)}${getServiceAppName(backup)}/`;
