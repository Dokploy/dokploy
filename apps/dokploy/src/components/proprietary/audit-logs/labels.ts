import type {
	AuditAction,
	AuditLog,
	AuditResourceType,
	AuditStatus,
} from "@dokploy/server/db/schema";

export const ACTION_CONFIG: Record<
	AuditAction,
	{ label: string; dot: string }
> = {
	create: { label: "Created", dot: "bg-green-600 dark:bg-green-500" },
	update: { label: "Updated", dot: "bg-blue-600 dark:bg-blue-400" },
	delete: { label: "Deleted", dot: "bg-destructive" },
	deploy: { label: "Deployed", dot: "bg-orange-600 dark:bg-orange-400" },
	redeploy: { label: "Redeployed", dot: "bg-orange-600 dark:bg-orange-400" },
	rebuild: { label: "Rebuilt", dot: "bg-orange-600 dark:bg-orange-400" },
	cancel: { label: "Cancelled", dot: "bg-yellow-600 dark:bg-yellow-500" },
	start: { label: "Started", dot: "bg-green-600 dark:bg-green-500" },
	stop: { label: "Stopped", dot: "bg-yellow-600 dark:bg-yellow-500" },
	reload: { label: "Reloaded", dot: "bg-orange-600 dark:bg-orange-400" },
	run: { label: "Ran", dot: "bg-orange-600 dark:bg-orange-400" },
	restore: { label: "Restored", dot: "bg-orange-600 dark:bg-orange-400" },
	move: { label: "Moved", dot: "bg-blue-600 dark:bg-blue-400" },
	import: { label: "Imported", dot: "bg-blue-600 dark:bg-blue-400" },
	export: { label: "Exported", dot: "bg-blue-600 dark:bg-blue-400" },
	download: { label: "Downloaded", dot: "bg-blue-600 dark:bg-blue-400" },
	open: { label: "Opened", dot: "bg-blue-600 dark:bg-blue-400" },
	enable: { label: "Enabled", dot: "bg-green-600 dark:bg-green-500" },
	disable: { label: "Disabled", dot: "bg-destructive" },
	reset: { label: "Reset", dot: "bg-yellow-600 dark:bg-yellow-500" },
	login: { label: "Login", dot: "bg-muted-foreground/70" },
	logout: { label: "Logout", dot: "bg-muted-foreground/70" },
};

export const RESOURCE_LABELS: Record<AuditResourceType, string> = {
	ai: "AI",
	apiKey: "API Key",
	application: "Application",
	auditLog: "Audit Logs",
	backup: "Backup",
	billing: "Billing",
	certificate: "Certificate",
	cloudServer: "Cloud Server",
	cluster: "Cluster",
	compose: "Compose",
	customRole: "Custom Role",
	deployment: "Deployment",
	destination: "S3 Destination",
	dnsProvider: "DNS Provider",
	docker: "Docker",
	domain: "Domain",
	environment: "Environment",
	gitProvider: "Git Provider",
	invitation: "Invitation",
	licenseKey: "License Key",
	telemetryProvider: "Logs & Metrics",
	mount: "Mount",
	network: "Network",
	notification: "Notification",
	organization: "Organization",
	passkey: "Passkey",
	password: "Password",
	port: "Port",
	previewDeployment: "Preview Deployment",
	project: "Project",
	redirect: "Redirect",
	registry: "Registry",
	resourceLimitProfile: "Resource Limit Profile",
	sandbox: "Sandbox",
	schedule: "Schedule",
	scim: "SCIM",
	security: "Security",
	server: "Server",
	service: "Service",
	session: "Session",
	settings: "Settings",
	sshKey: "SSH Key",
	sso: "SSO",
	swarm: "Swarm",
	tag: "Tag",
	terminal: "Terminal",
	twoFactor: "Two-Factor Authentication",
	user: "User",
	vaultProvider: "Vault Provider",
	kubernetes: "Kubernetes",
	kubernetesCluster: "Kubernetes Cluster",
	volumeBackup: "Volume Backup",
	whitelabeling: "Whitelabeling",
};

export const STATUS_LABELS: Record<AuditStatus, string> = {
	success: "Success",
	failed: "Failed",
	denied: "Denied",
};

export const AUTH_METHOD_LABELS: Record<string, string> = {
	session: "Session",
	apiKey: "API key",
	oauth: "MCP",
	webhook: "Webhook",
	anonymous: "Not signed in",
};

export const parseMetadata = (
	metadata: string | null,
): Record<string, unknown> => {
	if (!metadata) return {};
	try {
		return JSON.parse(metadata);
	} catch {
		return { metadata };
	}
};

export const describeEvent = (log: AuditLog) => {
	const action = ACTION_CONFIG[log.action as AuditAction]?.label ?? log.action;
	if (log.resourceType === "session") return action;
	const resource =
		RESOURCE_LABELS[log.resourceType as AuditResourceType] ?? log.resourceType;
	return `${action} ${resource}`;
};

export const describeAccess = (log: AuditLog) =>
	log.authMethod &&
	[
		AUTH_METHOD_LABELS[log.authMethod] ?? log.authMethod,
		log.authClientName ?? log.authClientId,
	]
		.filter(Boolean)
		.join(" · ");
