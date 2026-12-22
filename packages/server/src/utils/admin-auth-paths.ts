const IMPERSONATION_PATHS = [
	"/admin/impersonate-user",
	"/admin/stop-impersonating",
];

// An allowlist, so admin endpoints added by a better-auth upgrade start out blocked.
export const isBlockedAdminAuthPath = (path: string, isCloud: boolean) =>
	path.startsWith("/admin/") &&
	!(isCloud && IMPERSONATION_PATHS.includes(path));
