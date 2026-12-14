import type { findVolumeBackupById } from "@dokploy/server/services/volume-backups";

export const getVolumeBackupServerId = (
	volumeBackup: Awaited<ReturnType<typeof findVolumeBackupById>>,
) =>
	volumeBackup.application?.serverId ||
	volumeBackup.compose?.serverId ||
	volumeBackup.postgres?.serverId ||
	volumeBackup.mysql?.serverId ||
	volumeBackup.mariadb?.serverId ||
	volumeBackup.mongo?.serverId ||
	volumeBackup.redis?.serverId ||
	volumeBackup.libsql?.serverId;
