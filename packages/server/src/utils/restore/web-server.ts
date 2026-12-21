import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IS_CLOUD, paths } from "@dokploy/server/constants";
import { db } from "@dokploy/server/db";
import { encryptStoredSecrets } from "@dokploy/server/db/encrypt-secrets";
import { resetRestoredKeys } from "@dokploy/server/lib/encryption";
import type { Destination } from "@dokploy/server/services/destination";
import { reloginAllRegistries } from "@dokploy/server/services/registry";
import { quote } from "shell-quote";
import {
	getDownloadRemote,
	getRcloneFlags,
	getS3CredentialsOptions,
} from "../backups/utils";
import { execAsync } from "../process/execAsync";

export const restoreWebServerBackup = async (
	destination: Destination,
	backupFile: string,
	emit: (log: string) => void,
) => {
	if (IS_CLOUD) {
		return;
	}
	try {
		const backupPath = getDownloadRemote(destination, backupFile);
		const rcloneFlags = getRcloneFlags(
			destination,
			backupPath,
			await getS3CredentialsOptions(),
		);
		const { BASE_PATH } = paths();

		// Create a temporary directory outside of BASE_PATH
		const tempDir = await mkdtemp(join(tmpdir(), "dokploy-restore-"));

		try {
			emit("Starting restore...");
			emit(`Backup path: ${backupPath}`);
			emit(`Temp directory: ${tempDir}`);

			// Create temp directory
			emit("Creating temporary directory...");
			await execAsync(`mkdir -p ${tempDir}`);

			// Download backup from S3
			emit("Downloading backup from S3...");
			await execAsync(
				`rclone copyto ${rcloneFlags.join(" ")} ${quote([backupPath])} ${quote([`${tempDir}/${backupFile}`])}`,
			);

			// List files before extraction
			emit("Listing files before extraction...");
			const { stdout: beforeFiles } = await execAsync(`ls -la ${tempDir}`);
			emit(`Files before extraction: ${beforeFiles}`);

			// Extract backup
			emit("Extracting backup...");
			await execAsync(
				`cd ${quote([tempDir])} && unzip ${quote([backupFile])} > /dev/null 2>&1`,
			);

			emit("Validating backup before wiping target directory...");

			// Check if database.sql.gz exists and decompress it
			const { stdout: hasGzFile } = await execAsync(
				`ls ${tempDir}/database.sql.gz || true`,
			);
			if (hasGzFile.includes("database.sql.gz")) {
				emit("Found compressed database file, decompressing...");
				await execAsync(`cd ${tempDir} && gunzip database.sql.gz`);
			}

			// Verify database file exists
			const { stdout: hasSqlFile } = await execAsync(
				`ls ${tempDir}/database.sql || true`,
			);
			if (!hasSqlFile.includes("database.sql")) {
				throw new Error("Database file not found after extraction");
			}

			const { stdout: hasFilesystem } = await execAsync(
				`ls -ld ${tempDir}/filesystem || true`,
			);
			if (!hasFilesystem.startsWith("d")) {
				throw new Error("Filesystem backup not found after extraction");
			}

			const { stdout: postgresContainer } = await execAsync(
				`docker ps --filter "name=dokploy-postgres" --filter "status=running" -q | head -n 1`,
			);

			if (!postgresContainer) {
				throw new Error("Dokploy Postgres container not found");
			}

			const postgresContainerId = postgresContainer.trim();

			emit("Copying backup file into container...");
			await execAsync(
				`docker cp ${tempDir}/database.sql ${postgresContainerId}:/tmp/database.sql`,
			);

			emit("Checking database backup...");
			try {
				await execAsync(
					`docker exec ${postgresContainerId} pg_restore --list /tmp/database.sql > /dev/null`,
				);
			} catch {
				throw new Error("Database file is not a valid backup");
			}

			emit("Restoring filesystem...");
			emit(`Copying from ${tempDir}/filesystem/* to ${BASE_PATH}/`);

			emit("Cleaning target directory...");
			await execAsync(`rm -rf "${BASE_PATH}/"*`);

			emit("Setting up target directory...");
			await execAsync(`mkdir -p "${BASE_PATH}"`);

			emit("Copying files...");
			await execAsync(`cp -rp "${tempDir}/filesystem/"* "${BASE_PATH}/"`);

			emit("Starting database restore...");

			// Drop and recreate database
			emit("Disconnecting all users from database...");
			await execAsync(
				`docker exec ${postgresContainerId} psql -U dokploy postgres -c "SELECT pg_terminate_backend(pg_stat_activity.pid) FROM pg_stat_activity WHERE pg_stat_activity.datname = 'dokploy' AND pid <> pg_backend_pid();"`,
			);

			emit("Dropping existing database...");
			await execAsync(
				`docker exec ${postgresContainerId} psql -U dokploy postgres -c "DROP DATABASE IF EXISTS dokploy;"`,
			);

			emit("Creating fresh database...");
			await execAsync(
				`docker exec ${postgresContainerId} psql -U dokploy postgres -c "CREATE DATABASE dokploy;"`,
			);

			// Restore from the copied file
			emit("Running database restore...");
			await execAsync(
				`docker exec ${postgresContainerId} pg_restore -v -U dokploy -d dokploy /tmp/database.sql`,
			);

			// Cleanup the temporary file in the container
			emit("Cleaning up container temp file...");
			await execAsync(
				`docker exec ${postgresContainerId} rm /tmp/database.sql`,
			);

			// Lookup columns match by ciphertext, so the backup's rows must be re-encoded.
			emit("Encrypting stored secrets...");
			resetRestoredKeys();
			const failedColumns = (await encryptStoredSecrets(db))
				.filter((result) => result.failed !== 0)
				.map((result) => `${result.table}.${result.column}`);
			if (failedColumns.length > 0) {
				emit(
					`Warning: some stored secrets could not be decrypted or re-encrypted (${failedColumns.join(", ")}). If the backup comes from another server, it needs that server's encryption key; otherwise re-enter these credentials.`,
				);
			}

			// Docker credentials are not part of the backup, restore them from the DB
			emit("Re-authenticating registries...");
			try {
				await reloginAllRegistries(emit);
			} catch (error) {
				emit(
					`Warning: could not re-authenticate registries: ${
						error instanceof Error ? error.message : "unknown error"
					}`,
				);
			}

			emit("Restore completed successfully!");
		} finally {
			// Cleanup
			emit("Cleaning up temporary files...");
			await execAsync(`rm -rf ${tempDir}`);
		}
	} catch (error) {
		console.error(error);
		emit(
			`Error: ${
				error instanceof Error
					? error.message
					: "Error restoring web server backup"
			}`,
		);
		throw error;
	}
};
