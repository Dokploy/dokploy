import fs from "node:fs";
import path from "node:path";
import { paths } from "@dokploy/server/constants";

/**
 * Where Traefik writes the access log, as seen inside the Traefik container.
 *
 * It must not sit directly in the dynamic folder: Traefik's file provider
 * watches that folder and re-reads every config file on any event there, so
 * a log written line by line would reload the config on every request. The
 * watch is not recursive, so a subfolder of the existing mount is enough.
 */
export const TRAEFIK_ACCESS_LOG_FILE_PATH =
	"/etc/dokploy/traefik/dynamic/logs/access.log";

/** Host folder that holds the access log. */
export const getAccessLogDir = () =>
	path.join(paths().DYNAMIC_TRAEFIK_PATH, "logs");

/**
 * Host path of the access log. Installs that turned requests on before the
 * log moved keep writing to `dynamic/access.log` until requests are turned
 * off and on again, so fall back to it while the new file does not exist.
 */
export const getAccessLogPath = () => {
	const accessLogPath = path.join(getAccessLogDir(), "access.log");
	const legacyPath = path.join(paths().DYNAMIC_TRAEFIK_PATH, "access.log");

	if (!fs.existsSync(accessLogPath) && fs.existsSync(legacyPath)) {
		return legacyPath;
	}
	return accessLogPath;
};
