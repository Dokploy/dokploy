import { type ComponentType, lazy } from "react";
import { SETTINGS_SECTION_META } from "./section-meta";

// Sections load on demand: importing all of them made every settings page pull in ~80 extra modules.
const AiForm = lazy(() =>
	import("./ai-form").then((m) => ({ default: m.AiForm })),
);
const ShowBilling = lazy(() =>
	import("./billing/show-billing").then((m) => ({ default: m.ShowBilling })),
);
const ShowBillingInvoices = lazy(() =>
	import("./billing/show-billing-invoices").then((m) => ({
		default: m.ShowBillingInvoices,
	})),
);
const ShowCloudServers = lazy(() =>
	import("./billing/show-cloud-servers").then((m) => ({
		default: m.ShowCloudServers,
	})),
);
const ShowCertificates = lazy(() =>
	import("./certificates/show-certificates").then((m) => ({
		default: m.ShowCertificates,
	})),
);
const ShowRegistry = lazy(() =>
	import("./cluster/registry/show-registry").then((m) => ({
		default: m.ShowRegistry,
	})),
);
const ShowDestinations = lazy(() =>
	import("./destination/show-destinations").then((m) => ({
		default: m.ShowDestinations,
	})),
);
const ShowDnsProviders = lazy(() =>
	import("./dns/show-dns-providers").then((m) => ({
		default: m.ShowDnsProviders,
	})),
);
const ShowGitProviders = lazy(() =>
	import("./git/show-git-providers").then((m) => ({
		default: m.ShowGitProviders,
	})),
);
const ShowNotifications = lazy(() =>
	import("./notifications/show-notifications").then((m) => ({
		default: m.ShowNotifications,
	})),
);
const ShowSshKeys = lazy(() =>
	import("./ssh-keys/show-ssh-keys").then((m) => ({
		default: m.ShowDestinations,
	})),
);
const TagManager = lazy(() =>
	import("./tags/tag-manager").then((m) => ({ default: m.TagManager })),
);
const ShowVaultProviders = lazy(() =>
	import("./vault/show-vault-providers").then((m) => ({
		default: m.ShowVaultProviders,
	})),
);
const ShowAuditLogs = lazy(() =>
	import("~/components/proprietary/audit-logs/show-audit-logs").then((m) => ({
		default: m.ShowAuditLogs,
	})),
);
const BuildsSection = lazy(() =>
	import("./sections/builds-section").then((m) => ({
		default: m.BuildsSection,
	})),
);
const LicenseSection = lazy(() =>
	import("./sections/license-section").then((m) => ({
		default: m.LicenseSection,
	})),
);
const LogsAndMetricsSection = lazy(() =>
	import("./sections/logs-and-metrics-section").then((m) => ({
		default: m.LogsAndMetricsSection,
	})),
);
const ProfileSection = lazy(() =>
	import("./sections/profile-section").then((m) => ({
		default: m.ProfileSection,
	})),
);
const SessionsSection = lazy(() =>
	import("./sections/sessions-section").then((m) => ({
		default: m.SessionsSection,
	})),
);
const SsoSection = lazy(() =>
	import("./sections/sso-section").then((m) => ({ default: m.SsoSection })),
);
const UsersSection = lazy(() =>
	import("./sections/users-section").then((m) => ({ default: m.UsersSection })),
);
const WebServerSection = lazy(() =>
	import("./sections/web-server-section").then((m) => ({
		default: m.WebServerSection,
	})),
);
const WhitelabelingSection = lazy(() =>
	import("./sections/whitelabeling-section").then((m) => ({
		default: m.WhitelabelingSection,
	})),
);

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
