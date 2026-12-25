import {
	Activity,
	Bell,
	BotIcon,
	Boxes,
	ClipboardList,
	Cloud,
	CreditCard,
	Gauge,
	GitBranch,
	Globe,
	HardDrive,
	Key,
	KeyRound,
	LogIn,
	type LucideIcon,
	Package,
	Palette,
	Receipt,
	ScrollText,
	ShieldCheck,
	Ship,
	Smartphone,
	Tags,
	User,
	Users,
	Vault,
} from "lucide-react";
import type { RouterOutputs } from "~/utils/api";

export const SETTINGS_GROUPS = [
	"Account",
	"Organization",
	"Integrations",
	"Security",
	"Platform",
	"Billing",
	"Enterprise",
] as const;

export const SETTINGS_SECTION_META: {
	key: string;
	label: string;
	group: (typeof SETTINGS_GROUPS)[number];
	icon: LucideIcon;
	description: string;
	isEnabled?: (opts: {
		role?: string;
		isCloud: boolean;
		permissions?: RouterOutputs["user"]["getPermissions"];
	}) => boolean;
}[] = [
	{
		key: "profile",
		label: "Profile",
		group: "Account",
		icon: User,
		description:
			"Your name, avatar, email, password, passkeys and two-factor authentication.",
	},
	{
		key: "sessions",
		label: "Sessions",
		group: "Account",
		icon: Smartphone,
		description:
			"Devices signed in to your account. Revoke any session you do not recognize.",
	},
	{
		key: "users",
		label: "Members",
		group: "Organization",
		icon: Users,
		description:
			"People in this organization, their roles and the permissions each role grants.",
		isEnabled: ({ permissions }) => !!permissions?.member.read,
	},
	{
		key: "tags",
		label: "Tags",
		group: "Organization",
		icon: Tags,
		description: "Labels for grouping and filtering projects and services.",
		isEnabled: ({ permissions }) => !!permissions?.tag.read,
	},
	{
		key: "git-providers",
		label: "Git",
		group: "Integrations",
		icon: GitBranch,
		description:
			"Connect GitHub, GitLab, Bitbucket, Gitea and Azure DevOps so services can deploy from a repository on every push.",
		isEnabled: ({ permissions }) => !!permissions?.gitProviders.read,
	},
	{
		key: "registry",
		label: "Registries",
		group: "Integrations",
		icon: Package,
		description:
			"Container registries to pull private images from and push built images to.",
		isEnabled: ({ permissions }) => !!permissions?.registry.read,
	},
	{
		key: "dns",
		label: "DNS Providers",
		group: "Integrations",
		icon: Globe,
		description: "Let Dokploy manage DNS records for your domains.",
		isEnabled: ({ permissions }) => !!permissions?.dnsProvider.read,
	},
	{
		key: "destinations",
		label: "S3 Destinations",
		group: "Integrations",
		icon: HardDrive,
		description: "Buckets for database and volume backups.",
		isEnabled: ({ permissions }) => !!permissions?.destination.read,
	},
	{
		key: "notifications",
		label: "Notifications",
		group: "Integrations",
		icon: Bell,
		description: "Where deploy, backup and server alerts are sent.",
		isEnabled: ({ permissions }) => !!permissions?.notification.read,
	},
	{
		key: "ai",
		label: "AI",
		group: "Integrations",
		icon: BotIcon,
		description: "Model providers for the AI assistant and MCP access.",
		isEnabled: ({ permissions }) =>
			!!(
				permissions?.ai.read ||
				permissions?.ai.create ||
				permissions?.ai.update ||
				permissions?.ai.delete
			),
	},
	{
		key: "logs-and-metrics",
		label: "Logs & Metrics",
		group: "Integrations",
		icon: ScrollText,
		description: "Ship logs and metrics to an external observability provider.",
		isEnabled: ({ permissions }) => !!permissions?.telemetryProvider.read,
	},
	{
		key: "secrets",
		label: "Secrets",
		group: "Security",
		icon: Vault,
		description:
			"Vault providers referenced from environment variables with one syntax.",
		// Members get vaultProvider.read only for env editor autocomplete, so read alone does not open the page.
		isEnabled: ({ permissions }) =>
			!!(
				permissions?.vaultProvider.create ||
				permissions?.vaultProvider.update ||
				permissions?.vaultProvider.delete
			),
	},
	{
		key: "ssh-keys",
		label: "SSH Keys",
		group: "Security",
		icon: KeyRound,
		description:
			"Keys Dokploy uses to reach remote servers and private repositories.",
		isEnabled: ({ permissions }) => !!permissions?.sshKeys.read,
	},
	{
		key: "certificates",
		label: "Certificates",
		group: "Security",
		icon: ShieldCheck,
		description:
			"Custom TLS certificates for domains that do not use Let's Encrypt.",
		isEnabled: ({ permissions }) => !!permissions?.certificate.read,
	},
	{
		key: "server",
		label: "Web Server",
		group: "Platform",
		icon: Activity,
		description:
			"The Dokploy host itself: domain, Traefik, updates and cleanup.",
		isEnabled: ({ permissions, isCloud }) =>
			!!permissions?.organization.update && !isCloud,
	},
	{
		key: "deployments",
		label: "Builds",
		group: "Platform",
		icon: Boxes,
		description:
			"How deployments run: how many builds each server can run at the same time.",
		isEnabled: ({ permissions, isCloud }) =>
			!!permissions?.server.read && !isCloud,
	},
	{
		key: "kubernetes",
		label: "Kubernetes",
		group: "Platform",
		icon: Ship,
		description: "Clusters your applications can be deployed to.",
		isEnabled: ({ permissions }) => !!permissions?.kubernetes.read,
	},
	{
		key: "billing",
		label: "Dokploy Connect",
		group: "Billing",
		icon: CreditCard,
		description:
			"Your Connect plan, the servers you connect and your payment method.",
		isEnabled: ({ role, isCloud }) => role === "owner" && isCloud,
	},
	{
		key: "cloud-servers",
		label: "Cloud Servers",
		group: "Billing",
		icon: Cloud,
		description: "Servers provisioned and billed by Dokploy Cloud.",
		isEnabled: ({ role, isCloud }) => role === "owner" && isCloud,
	},
	{
		key: "invoices",
		label: "Invoices",
		group: "Billing",
		icon: Receipt,
		description: "Every invoice for this organization, ready to download.",
		isEnabled: ({ role, isCloud }) => role === "owner" && isCloud,
	},
	{
		key: "license",
		label: "License",
		group: "Enterprise",
		icon: Key,
		description: "Your Enterprise license key and what it unlocks.",
		isEnabled: ({ role }) => role === "owner",
	},
	{
		key: "sso",
		label: "SSO",
		group: "Enterprise",
		icon: LogIn,
		description:
			"Sign in with your identity provider over OIDC or SAML, and provision users with SCIM.",
		isEnabled: ({ permissions }) => !!permissions?.organization.update,
	},
	{
		key: "audit-logs",
		label: "Audit Logs",
		group: "Enterprise",
		icon: ClipboardList,
		description: "Who did what and when, across every project and setting.",
		isEnabled: ({ permissions }) => !!permissions?.auditLog.read,
	},
	{
		key: "resource-limits",
		label: "Resource Limits",
		group: "Enterprise",
		icon: Gauge,
		description:
			"CPU and memory profiles per server that members cannot raise, with an override permission for chosen roles.",
		isEnabled: ({ role }) => role === "owner" || role === "admin",
	},
	{
		key: "whitelabeling",
		label: "Whitelabeling",
		group: "Enterprise",
		icon: Palette,
		description:
			"Your logo, name and colors in place of Dokploy, plus your own docs and support links.",
		isEnabled: ({ role, isCloud }) => role === "owner" && !isCloud,
	},
];
