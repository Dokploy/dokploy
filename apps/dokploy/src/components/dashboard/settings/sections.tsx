import type { ComponentType } from "react";
import { ShowAuditLogs } from "~/components/proprietary/audit-logs/show-audit-logs";
import { ResourceLimitsSection } from "~/components/proprietary/resource-limits/resource-limits-settings";
import { AiForm } from "./ai-form";
import { ShowBilling } from "./billing/show-billing";
import { ShowBillingInvoices } from "./billing/show-billing-invoices";
import { ShowCloudServers } from "./billing/show-cloud-servers";
import { ShowCertificates } from "./certificates/show-certificates";
import { ShowRegistry } from "./cluster/registry/show-registry";
import { ShowDestinations } from "./destination/show-destinations";
import { ShowDnsProviders } from "./dns/show-dns-providers";
import { ShowGitProviders } from "./git/show-git-providers";
import { ShowKubernetesClusters } from "./kubernetes/show-kubernetes-clusters";
import { ShowNotifications } from "./notifications/show-notifications";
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
import { ShowDestinations as ShowSshKeys } from "./ssh-keys/show-ssh-keys";
import { TagManager } from "./tags/tag-manager";
import { ShowVaultProviders } from "./vault/show-vault-providers";

export { SETTINGS_GROUPS } from "./section-meta";

const SECTION_COMPONENTS: Record<string, ComponentType> = {
	profile: ProfileSection,
	sessions: SessionsSection,
	users: UsersSection,
	sso: SsoSection,
	"audit-logs": ShowAuditLogs,
	"resource-limits": ResourceLimitsSection,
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
	kubernetes: ShowKubernetesClusters,
	billing: ShowBilling,
	invoices: ShowBillingInvoices,
	"cloud-servers": ShowCloudServers,
	license: LicenseSection,
};

export const SETTINGS_SECTIONS = SETTINGS_SECTION_META.map((section) => ({
	...section,
	component: SECTION_COMPONENTS[section.key] as ComponentType,
}));
