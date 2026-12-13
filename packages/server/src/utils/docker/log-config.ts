// Docker's default json-file driver never rotates, so long-running services fill the disk.
const LOG_OPTIONS = { "max-size": "10m", "max-file": "3" };

export const CAPPED_SERVICE_LOGS = { Name: "json-file", Options: LOG_OPTIONS };

export const CAPPED_CONTAINER_LOGS = {
	Type: "json-file" as const,
	Config: LOG_OPTIONS,
};
