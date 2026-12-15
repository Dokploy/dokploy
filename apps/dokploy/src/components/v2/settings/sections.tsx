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
import { ShowDestinations as ShowSshKeys } from "~/components/dashboard/settings/ssh-keys/show-ssh-keys";
import { TagManager } from "~/components/dashboard/settings/tags/tag-manager";
import { ShowVaultProviders } from "~/components/dashboard/settings/vault/show-vault-providers";
import { ShowAuditLogs } from "~/components/proprietary/audit-logs/show-audit-logs";
import { SETTINGS_SECTION_META } from "./section-meta";
import { BuildsSection } from "./sections/builds-section";
import { LicenseSection } from "./sections/license-section";
import { LogsAndMetricsSection } from "./sections/logs-and-metrics-section";
import { ProfileSection } from "./sections/profile-section";
import { SessionsSection } from "./sections/sessions-section";
import { SsoSection } from "./sections/sso-section";
import { UsersSection } from "./sections/users-section";
import { WebServerSection } from "./sections/web-server-section";
import { WhitelabelingSection } from "./sections/whitelabeling-section";

export { SETTINGS_GROUPS } from "./section-meta";

const SECTION_COMPONENTS: Record<string, ComponentType> = {
	profile: ProfileSection,
	sessions: SessionsSection,
	users: UsersSection,
	sso: SsoSection,
	"audit-logs": ShowAuditLogs,
	tags: TagManager,
	whitelabeling: WhitelabelingSection,
	"git-providers": ShowGitProviders,
	registry: ShowRegistry,
	dns: ShowDnsProviders,
	destinations: ShowDestinations,
	notifications: ShowNotifications,
	ai: AiForm,
	"logs-and-metrics": LogsAndMetricsSection,
	secrets: ShowVaultProviders,
	"ssh-keys": ShowSshKeys,
	certificates: ShowCertificates,
	server: WebServerSection,
	deployments: BuildsSection,
	billing: ShowBilling,
	invoices: ShowBillingInvoices,
	"cloud-servers": ShowCloudServers,
	license: LicenseSection,
};

export const SETTINGS_SECTIONS = SETTINGS_SECTION_META.map((section) => ({
	...section,
	component: SECTION_COMPONENTS[section.key] as ComponentType,
}));
