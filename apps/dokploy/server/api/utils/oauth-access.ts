// A connected app is bound to one organization and can be revoked. It must not
// reach anything that mints other credentials, touches the user's account,
// spends money or acts on a different organization.
const BLOCKED_ROUTERS = new Set([
	"cloudServer",
	"customRole",
	"licenseKey",
	"mcp",
	"organization",
	"ownershipTransfer",
	"scim",
	"sensitiveAction",
	"sso",
	"stripe",
	"user",
]);

const ALLOWED_PATHS = new Set([
	"organization.active",
	"user.getPermissions",
	"user.getServerMetrics",
	"user.getMonitoringStatus",
	"user.session",
]);

export const isAllowedForOAuthClient = (path: string) =>
	ALLOWED_PATHS.has(path) || !BLOCKED_ROUTERS.has(path.split(".")[0] ?? "");
