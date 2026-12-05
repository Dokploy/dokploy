import {
	Activity,
	Bell,
	BotIcon,
	Boxes,
	ClipboardList,
	CreditCard,
	FileText,
	GitBranch,
	Globe,
	HardDrive,
	Key,
	KeyRound,
	LogIn,
	type LucideIcon,
	Package,
	Palette,
	ScrollText,
	Server,
	ServerCog,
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

export interface SettingsSection {
	key: string;
	label: string;
	group: string;
	description: string;
	icon: LucideIcon;
	component: ComponentType;
}

interface SectionAccess {
	role?: string;
	permissions?: RouterOutputs["user"]["getPermissions"];
	isCloud: boolean;
}

// Mirrors the settings conditions of the classic sidebar (components/layouts/side.tsx).
export function getSettingsSections({
	role,
	permissions,
	isCloud,
}: SectionAccess): SettingsSection[] {
	const isOwner = role === "owner";
	const sections: (SettingsSection & { enabled: boolean })[] = [
		{
			key: "profile",
			label: "Profile",
			group: "Account",
			description:
				"Your name, avatar, email, password, two-factor authentication and API keys.",
			icon: User,
			component: ProfileSection,
			enabled: true,
		},
		{
			key: "sessions",
			label: "Sessions",
			group: "Account",
			description:
				"Devices signed in to your account. Revoke any session you do not recognize.",
			icon: Smartphone,
			component: ShowSessions,
			enabled: true,
		},
		{
			key: "members",
			label: "Members",
			group: "Organization",
			description:
				"People in this organization, their roles and the projects each one can access.",
			icon: Users,
			component: UsersSection,
			enabled: !!permissions?.member.read,
		},
		{
			key: "sso",
			label: "SSO",
			group: "Organization",
			description:
				"Sign in with your identity provider over OIDC or SAML, and protect applications behind SSO.",
			icon: LogIn,
			component: SsoSection,
			enabled: !!permissions?.organization.update,
		},
		{
			key: "audit-logs",
			label: "Audit Logs",
			group: "Organization",
			description: "Who did what and when, across every project and setting.",
			icon: ClipboardList,
			component: ShowAuditLogs,
			enabled: !!permissions?.auditLog.read,
		},
		{
			key: "tags",
			label: "Tags",
			group: "Organization",
			description: "Labels for grouping and filtering projects.",
			icon: Tags,
			component: TagManager,
			enabled: !!permissions?.tag.read,
		},
		{
			key: "whitelabeling",
			label: "Whitelabeling",
			group: "Organization",
			description:
				"Your logo, name and colors in place of Dokploy, plus your own docs and support links.",
			icon: Palette,
			component: WhitelabelingSection,
			enabled: isOwner && !isCloud,
		},
		{
			key: "git",
			label: "Git",
			group: "Integrations",
			description:
				"Connect GitHub, GitLab, Bitbucket and Gitea so services can deploy from a repository on every push.",
			icon: GitBranch,
			component: ShowGitProviders,
			enabled: !!permissions?.gitProviders.read,
		},
		{
			key: "registry",
			label: "Registries",
			group: "Integrations",
			description:
				"Container registries to pull private images from and push built images to.",
			icon: Package,
			component: ShowRegistry,
			enabled: !!permissions?.registry.read,
		},
		{
			key: "dns",
			label: "DNS Providers",
			group: "Integrations",
			description:
				"Let Dokploy manage records and verify domains with your DNS provider.",
			icon: Globe,
			component: ShowDnsProviders,
			enabled: !!permissions?.dnsProvider.read,
		},
		{
			key: "destinations",
			label: "S3 Destinations",
			group: "Integrations",
			description: "Buckets for database and volume backups.",
			icon: HardDrive,
			component: ShowDestinations,
			enabled: !!permissions?.destination.read,
		},
		{
			key: "notifications",
			label: "Notifications",
			group: "Integrations",
			description: "Where deploy, backup and server alerts are sent.",
			icon: Bell,
			component: ShowNotifications,
			enabled: !!permissions?.notification.read,
		},
		{
			key: "ai",
			label: "AI",
			group: "Integrations",
			description: "Model providers for the AI assistant.",
			icon: BotIcon,
			component: AiForm,
			enabled: !!(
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
			description:
				"Ship logs and metrics to an external observability provider.",
			icon: ScrollText,
			component: LogsAndMetricsSection,
			enabled: !!permissions?.telemetryProvider.read,
		},
		{
			key: "secrets",
			label: "Secrets",
			group: "Security",
			description:
				"Vault providers referenced from environment variables with one syntax.",
			icon: Vault,
			component: ShowVaultProviders,
			enabled: !!permissions?.vaultProvider.create,
		},
		{
			key: "ssh-keys",
			label: "SSH Keys",
			group: "Security",
			description:
				"Keys Dokploy uses to reach remote servers and private repositories.",
			icon: KeyRound,
			component: ShowSshKeys,
			enabled: !!permissions?.sshKeys.read,
		},
		{
			key: "certificates",
			label: "Certificates",
			group: "Security",
			description:
				"Custom TLS certificates for domains that do not use Let's Encrypt.",
			icon: ShieldCheck,
			component: ShowCertificates,
			enabled: !!permissions?.certificate.read,
		},
		{
			key: "web-server",
			label: "Web Server",
			group: "Platform",
			description:
				"The Dokploy host itself: domain, Traefik, updates, cleanup and backups.",
			icon: Activity,
			component: WebServerSection,
			enabled: !!permissions?.organization.update && !isCloud,
		},
		{
			key: "servers",
			label: "Remote Servers",
			group: "Platform",
			description: "Servers Dokploy deploys to and builds on over SSH.",
			icon: Server,
			component: ShowServers,
			enabled: !!permissions?.server.read,
		},
		{
			key: "builds",
			label: "Builds",
			group: "Platform",
			description:
				"How many deployments can build at the same time on each server.",
			icon: Boxes,
			component: BuildsSection,
			enabled: !!permissions?.server.read && !isCloud,
		},
		{
			key: "billing",
			label: "Billing",
			group: "Plan",
			description: "Your plan, server count and payment method.",
			icon: CreditCard,
			component: ShowBilling,
			enabled: isOwner && isCloud,
		},
		{
			key: "cloud-servers",
			label: "Cloud Servers",
			group: "Plan",
			description: "Servers provisioned and billed through Dokploy Cloud.",
			icon: ServerCog,
			component: ShowCloudServers,
			enabled: isOwner && isCloud,
		},
		{
			key: "invoices",
			label: "Invoices",
			group: "Plan",
			description: "Every invoice for this organization.",
			icon: FileText,
			component: ShowBillingInvoices,
			enabled: isOwner && isCloud,
		},
		{
			key: "license",
			label: "License",
			group: "Plan",
			description: "Your Enterprise license key and what it unlocks.",
			icon: Key,
			component: LicenseSection,
			enabled: isOwner,
		},
	];
	return sections.filter((section) => section.enabled);
}
