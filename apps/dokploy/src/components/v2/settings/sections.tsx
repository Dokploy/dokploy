import {
	Activity,
	Bell,
	BotIcon,
	Boxes,
	ClipboardList,
	Cloud,
	CreditCard,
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
	Server,
	ShieldCheck,
	Smartphone,
	Tags,
	User,
	Users,
	Vault,
} from "lucide-react";
import type { ComponentType } from "react";
import { AiForm } from "~/components/dashboard/settings/ai-form";
import { ShowBilling } from "~/components/dashboard/settings/billing/show-billing";
import { ShowBillingInvoices } from "~/components/dashboard/settings/billing/show-billing-invoices";
import { ShowCloudServers } from "~/components/dashboard/settings/billing/show-cloud-servers";
import { ShowCertificates } from "~/components/dashboard/settings/certificates/show-certificates";
import { ShowRegistry } from "~/components/dashboard/settings/cluster/registry/show-registry";
import { ShowDestinations } from "~/components/dashboard/settings/destination/show-destinations";
import { ShowDnsProviders } from "~/components/dashboard/settings/dns/show-dns-providers";
import { ShowGitProviders } from "~/components/dashboard/settings/git/show-git-providers";
import { ShowNotifications } from "~/components/dashboard/settings/notifications/show-notifications";
import { ShowServers } from "~/components/dashboard/settings/servers/show-servers";
import { ShowSessions } from "~/components/dashboard/settings/sessions/show-sessions";
import { ShowDestinations as ShowSshKeys } from "~/components/dashboard/settings/ssh-keys/show-ssh-keys";
import { TagManager } from "~/components/dashboard/settings/tags/tag-manager";
import { ShowVaultProviders } from "~/components/dashboard/settings/vault/show-vault-providers";
import { ShowAuditLogs } from "~/components/proprietary/audit-logs/show-audit-logs";
import type { RouterOutputs } from "~/utils/api";
import { BuildsSection } from "./sections/builds-section";
import { LicenseSection } from "./sections/license-section";
import { LogsAndMetricsSection } from "./sections/logs-and-metrics-section";
import { ProfileSection } from "./sections/profile-section";
import { SsoSection } from "./sections/sso-section";
import { UsersSection } from "./sections/users-section";
import { WebServerSection } from "./sections/web-server-section";
import { WhitelabelingSection } from "./sections/whitelabeling-section";

export const SETTINGS_GROUPS = [
	"Account",
	"Organization",
	"Integrations",
	"Security",
	"Platform",
	"Plan",
] as const;

export const SETTINGS_SECTIONS: {
	key: string;
	label: string;
	group: (typeof SETTINGS_GROUPS)[number];
	icon: LucideIcon;
	description: string;
	component: ComponentType;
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
		component: ProfileSection,
	},
	{
		key: "sessions",
		label: "Sessions",
		group: "Account",
		icon: Smartphone,
		description:
			"Devices signed in to your account. Revoke any session you do not recognize.",
		component: ShowSessions,
	},
	{
		key: "users",
		label: "Members",
		group: "Organization",
		icon: Users,
		description:
			"People in this organization, their roles and the permissions each role grants.",
		component: UsersSection,
		isEnabled: ({ permissions }) => !!permissions?.member.read,
	},
	{
		key: "sso",
		label: "SSO",
		group: "Organization",
		icon: LogIn,
		description:
			"Sign in with your identity provider over OIDC or SAML, and provision users with SCIM.",
		component: SsoSection,
		isEnabled: ({ permissions }) => !!permissions?.organization.update,
	},
	{
		key: "audit-logs",
		label: "Audit Logs",
		group: "Organization",
		icon: ClipboardList,
		description: "Who did what and when, across every project and setting.",
		component: ShowAuditLogs,
		isEnabled: ({ permissions }) => !!permissions?.auditLog.read,
	},
	{
		key: "tags",
		label: "Tags",
		group: "Organization",
		icon: Tags,
		description: "Labels for grouping and filtering projects and services.",
		component: TagManager,
		isEnabled: ({ permissions }) => !!permissions?.tag.read,
	},
	{
		key: "whitelabeling",
		label: "Whitelabeling",
		group: "Organization",
		icon: Palette,
		description:
			"Your logo, name and colors in place of Dokploy, plus your own docs and support links.",
		component: WhitelabelingSection,
		isEnabled: ({ role, isCloud }) => role === "owner" && !isCloud,
	},
	{
		key: "git-providers",
		label: "Git",
		group: "Integrations",
		icon: GitBranch,
		description:
			"Connect GitHub, GitLab, Bitbucket and Gitea so services can deploy from a repository on every push.",
		component: ShowGitProviders,
		isEnabled: ({ permissions }) => !!permissions?.gitProviders.read,
	},
	{
		key: "registry",
		label: "Registries",
		group: "Integrations",
		icon: Package,
		description:
			"Container registries to pull private images from and push built images to.",
		component: ShowRegistry,
		isEnabled: ({ permissions }) => !!permissions?.registry.read,
	},
	{
		key: "dns",
		label: "DNS Providers",
		group: "Integrations",
		icon: Globe,
		description:
			"Let Dokploy create records and verify domains in Cloudflare and Route53. Zones open as sub-pages.",
		component: ShowDnsProviders,
		isEnabled: ({ permissions }) => !!permissions?.dnsProvider.read,
	},
	{
		key: "destinations",
		label: "S3 Destinations",
		group: "Integrations",
		icon: HardDrive,
		description: "Buckets for database and volume backups.",
		component: ShowDestinations,
		isEnabled: ({ permissions }) => !!permissions?.destination.read,
	},
	{
		key: "notifications",
		label: "Notifications",
		group: "Integrations",
		icon: Bell,
		description: "Where deploy, backup and server alerts are sent.",
		component: ShowNotifications,
		isEnabled: ({ permissions }) => !!permissions?.notification.read,
	},
	{
		key: "ai",
		label: "AI",
		group: "Integrations",
		icon: BotIcon,
		description: "Model providers for the AI assistant and MCP access.",
		component: AiForm,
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
		component: LogsAndMetricsSection,
		isEnabled: ({ permissions }) => !!permissions?.telemetryProvider.read,
	},
	{
		key: "secrets",
		label: "Secrets",
		group: "Security",
		icon: Vault,
		description:
			"Vault providers referenced from environment variables with one syntax.",
		component: ShowVaultProviders,
		isEnabled: ({ permissions }) => !!permissions?.vaultProvider.create,
	},
	{
		key: "ssh-keys",
		label: "SSH Keys",
		group: "Security",
		icon: KeyRound,
		description:
			"Keys Dokploy uses to reach remote servers and private repositories.",
		component: ShowSshKeys,
		isEnabled: ({ permissions }) => !!permissions?.sshKeys.read,
	},
	{
		key: "certificates",
		label: "Certificates",
		group: "Security",
		icon: ShieldCheck,
		description:
			"Custom TLS certificates for domains that do not use Let's Encrypt.",
		component: ShowCertificates,
		isEnabled: ({ permissions }) => !!permissions?.certificate.read,
	},
	{
		key: "server",
		label: "Web Server",
		group: "Platform",
		icon: Activity,
		description:
			"The Dokploy host itself: domain, Traefik, updates and cleanup.",
		component: WebServerSection,
		isEnabled: ({ permissions, isCloud }) =>
			!!permissions?.organization.update && !isCloud,
	},
	{
		key: "servers",
		label: "Remote Servers",
		group: "Platform",
		icon: Server,
		description:
			"Servers Dokploy deploys to over SSH, including build servers and swarm nodes.",
		component: ShowServers,
		isEnabled: ({ permissions }) => !!permissions?.server.read,
	},
	{
		key: "deployments",
		label: "Builds",
		group: "Platform",
		icon: Boxes,
		description:
			"How deployments run: how many builds each server can run at the same time.",
		component: BuildsSection,
		isEnabled: ({ permissions, isCloud }) =>
			!!permissions?.server.read && !isCloud,
	},
	{
		key: "billing",
		label: "Billing",
		group: "Plan",
		icon: CreditCard,
		description: "Your plan, server count and payment method.",
		component: ShowBilling,
		isEnabled: ({ role, isCloud }) => role === "owner" && isCloud,
	},
	{
		key: "invoices",
		label: "Invoices",
		group: "Plan",
		icon: Receipt,
		description: "Every invoice for this organization, ready to download.",
		component: ShowBillingInvoices,
		isEnabled: ({ role, isCloud }) => role === "owner" && isCloud,
	},
	{
		key: "cloud-servers",
		label: "Cloud Servers",
		group: "Plan",
		icon: Cloud,
		description: "Servers provisioned and billed by Dokploy Cloud.",
		component: ShowCloudServers,
		isEnabled: ({ role, isCloud }) => role === "owner" && isCloud,
	},
	{
		key: "license",
		label: "License",
		group: "Plan",
		icon: Key,
		description: "Your Enterprise license key and what it unlocks.",
		component: LicenseSection,
		isEnabled: ({ role }) => role === "owner",
	},
];
