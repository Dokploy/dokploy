import { createCipheriv, randomBytes } from "node:crypto";
import { IS_CLOUD } from "@dokploy/server/constants";
import { db } from "@dokploy/server/db";
import {
	backups,
	compose as composeTable,
	libsql as libsqlTable,
	mariadb as mariadbTable,
	mongo as mongoTable,
	mysql as mysqlTable,
	postgres as postgresTable,
} from "@dokploy/server/db/schema";
import {
	DISALLOWED_ADDITIONAL_FLAG_ERROR,
	isDisallowedAdditionalFlag,
} from "@dokploy/server/db/validations/destination";
import { isEncrypted } from "@dokploy/server/lib/encryption";
import { logger } from "@dokploy/server/lib/logger";
import {
	type BackupSchedule,
	findBackupById,
} from "@dokploy/server/services/backup";
import type { Destination } from "@dokploy/server/services/destination";
import { getWebServerSettings } from "@dokploy/server/services/web-server-settings";
import { and, eq, inArray, ne } from "drizzle-orm";
import { scheduledJobs, scheduleJob } from "node-schedule";
import { quote } from "shell-quote";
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
	scheduleJob(backupId, schedule, async () => {
		const backup = await findBackupById(backupId);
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

export const getBackupTimestamp = () =>
	new Date().toISOString().replace(/[:.]/g, "-");

export const getBackupFileName = (
	customName: string | null | undefined,
	extension: string,
	fixedPrefix?: string,
	suffix?: string,
) =>
	`${[fixedPrefix, customName, getBackupTimestamp(), suffix].filter(Boolean).join("-")}.${extension}`;

export const getBackupShortId = (appName: string) =>
	appName.slice(appName.lastIndexOf("-") + 1);

type BackupFilesSource = Pick<
	BackupSchedule,
	"appName" | "customName" | "databaseType"
>;

const PLAIN_DATE = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9][T_]*Z";
const WEB_SERVER_FILES = "{*.zip,*.zip.bin}";

const toInclude = (patterns: string[]) =>
	`{${patterns.join(",")}}.{sql.gz,bson.gz,sql.gz.bin,bson.gz.bin}`;

const getOwnPatterns = (backup: BackupFilesSource) => [
	`${backup.appName}-*`,
	`*-${getBackupShortId(backup.appName)}`,
];

type FolderSibling = { customName: string | null };

const sharesFileNames = (
	backup: BackupFilesSource,
	siblings: FolderSibling[],
) =>
	siblings.some(
		(other) => (other.customName || "") === (backup.customName || ""),
	);

export const getBackupFilesInclude = (
	backup: BackupFilesSource,
	siblings: FolderSibling[],
) => {
	if (backup.databaseType === "web-server") return WEB_SERVER_FILES;
	const patterns = getOwnPatterns(backup);
	if (!siblings.length) {
		patterns.push(PLAIN_DATE, `*-${PLAIN_DATE}`);
	} else if (!sharesFileNames(backup, siblings)) {
		patterns.push(
			backup.customName ? `${backup.customName}-${PLAIN_DATE}` : PLAIN_DATE,
		);
	}
	return toInclude(patterns);
};

export const getBackupListInclude = (
	backup: BackupFilesSource,
	siblings: FolderSibling[],
) => {
	if (backup.databaseType === "web-server") return WEB_SERVER_FILES;
	const patterns = [...getOwnPatterns(backup), PLAIN_DATE];
	if (!siblings.length) {
		patterns.push(`*-${PLAIN_DATE}`);
	} else if (backup.customName) {
		patterns.push(`${backup.customName}-${PLAIN_DATE}`);
	}
	return toInclude(patterns);
};

export const normalizeS3Path = (prefix: string) => {
	// Trim whitespace and remove leading/trailing slashes
	const normalizedPrefix = prefix.trim().replace(/^\/+|\/+$/g, "");
	// Return empty string if prefix is empty, otherwise append trailing slash
	return normalizedPrefix ? `${normalizedPrefix}/` : "";
};

export interface S3CredentialsOptions {
	serverId?: string | null;
	hostEnvAuthOrganizationId?: string | null;
}

export const getS3CredentialsOptions = async (
	serverId?: string | null,
): Promise<S3CredentialsOptions> => {
	if (IS_CLOUD || serverId?.trim()) {
		return { serverId };
	}
	const settings = await getWebServerSettings();
	return {
		serverId,
		hostEnvAuthOrganizationId: settings?.s3EnvAuthOrganizationId ?? null,
	};
};

export const getS3Credentials = (
	destination: Pick<
		Destination,
		| "accessKey"
		| "secretAccessKey"
		| "region"
		| "endpoint"
		| "provider"
		| "additionalFlags"
	> & { organizationId?: string | null },
	options?: S3CredentialsOptions,
) => {
	const { accessKey, secretAccessKey, region, endpoint, provider } =
		destination;
	const hasAccessKey = Boolean(accessKey?.trim());
	const hasSecretAccessKey = Boolean(secretAccessKey?.trim());

	if (hasAccessKey !== hasSecretAccessKey) {
		throw new Error(
			"Both Access Key ID and Secret Access Key must be provided together, or both left empty to use IAM role / environment credentials",
		);
	}

	if (destination.additionalFlags?.some(isDisallowedAdditionalFlag)) {
		throw new Error(DISALLOWED_ADDITIONAL_FLAG_ERROR);
	}

	const rcloneFlags: string[] = [];

	if (provider) {
		rcloneFlags.push(`--s3-provider=${quote([provider])}`);
	}

	if (hasAccessKey && hasSecretAccessKey) {
		rcloneFlags.push(
			`--s3-access-key-id=${quote([accessKey])}`,
			`--s3-secret-access-key=${quote([secretAccessKey])}`,
		);
	} else {
		if (IS_CLOUD) {
			throw new Error(
				"IAM role / environment authentication is not supported on Dokploy Cloud",
			);
		}
		const allowedOnHost =
			!!destination.organizationId &&
			destination.organizationId === options?.hostEnvAuthOrganizationId;
		if (!options?.serverId?.trim() && !allowedOnHost) {
			throw new Error(
				"IAM role / environment authentication on the Dokploy server must be enabled by the instance owner in S3 Destinations settings",
			);
		}
		rcloneFlags.push("--s3-env-auth=true");
	}

	if (region) {
		rcloneFlags.push(`--s3-region=${quote([region])}`);
	}

	if (endpoint) {
		rcloneFlags.push(`--s3-endpoint=${quote([endpoint])}`);
	}

	rcloneFlags.push("--s3-no-check-bucket", "--s3-force-path-style");

	if (destination.additionalFlags?.length) {
		rcloneFlags.push(...destination.additionalFlags);
	}

	return rcloneFlags;
};

const RCLONE_OBSCURE_KEY = Buffer.from(
	"9c935b48730a554d6bfd7c63c886a92bd390198eb8128afbf4de162b8b95f638",
	"hex",
);

export const getRcloneFlags = (
	destination: Destination,
	remote: string,
	options?: S3CredentialsOptions,
) => {
	if (!remote.startsWith(":crypt:"))
		return getS3Credentials(destination, options);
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
		...getS3Credentials(destination, options),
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
		echo "[$(date)] ❌ Error: Container not found" >> ${logPath};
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

const SERVICE_IDS = [
	"postgresId",
	"mysqlId",
	"mariadbId",
	"mongoId",
	"libsqlId",
	"composeId",
] as const;

export const getBackupFolderSiblings = async (backup: BackupSchedule) => {
	const serviceId = SERVICE_IDS.find((id) => backup[id]);
	if (!serviceId) return [];
	const others = await db.query.backups.findMany({
		where: and(
			eq(backups[serviceId], backup[serviceId] as string),
			ne(backups.backupId, backup.backupId),
		),
		columns: { prefix: true, customName: true, serviceName: true },
		with: { destination: { columns: { bucket: true } } },
	});
	return others.filter(
		(other) =>
			other.destination.bucket === backup.destination.bucket &&
			normalizeS3Path(other.prefix) === normalizeS3Path(backup.prefix) &&
			(other.serviceName || "") === (backup.serviceName || ""),
	);
};

export const getDatabaseBackupPath = async (
	backup: BackupSchedule,
	extension: string,
) => {
	const siblings = await getBackupFolderSiblings(backup);
	const suffix = sharesFileNames(backup, siblings)
		? getBackupShortId(backup.appName)
		: undefined;
	return `${getBackupFolder(backup)}${getBackupFileName(backup.customName, extension, undefined, suffix)}`;
};

const SERVICE_TABLES = [
	postgresTable,
	mysqlTable,
	mariadbTable,
	mongoTable,
	libsqlTable,
	composeTable,
];

export const isOtherServiceFolder = async (
	dir: string,
	ownFolders: string[],
) => {
	const names = dir
		.split("/")
		.flatMap((segment) => [
			segment,
			...[...segment.matchAll(/_/g)].map((match) =>
				segment.slice(0, match.index),
			),
		])
		.filter((name) => name && !ownFolders.includes(name));
	if (!names.length) return false;
	const found = await Promise.all(
		SERVICE_TABLES.map((table) =>
			db
				.select({ appName: table.appName })
				.from(table)
				.where(inArray(table.appName, names))
				.limit(1),
		),
	);
	return found.some((rows) => rows.length > 0);
};
