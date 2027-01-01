const COMPOSE_BACKUP_CREDENTIALS: Record<string, string[]> = {
	postgres: ["databaseUser"],
	mariadb: ["databaseUser", "databasePassword"],
	mongo: ["databaseUser", "databasePassword"],
	mysql: ["databaseRootPassword"],
};

// Returns why a compose backup can't run, or null when its credentials are complete
export const getComposeBackupCredentialsError = (
	databaseType: string,
	metadata: unknown,
): string | null => {
	const required = COMPOSE_BACKUP_CREDENTIALS[databaseType];
	if (!required) {
		return `Compose backups don't support the database type "${databaseType}"`;
	}
	const credentials = (
		metadata as Record<string, Record<string, unknown> | undefined> | null
	)?.[databaseType];
	const missing = required.filter((field) => {
		const value = credentials?.[field];
		return typeof value !== "string" || !value;
	});
	if (!missing.length) return null;
	return `Compose backup is missing ${missing.map((field) => `metadata.${databaseType}.${field}`).join(", ")}`;
};
