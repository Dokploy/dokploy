import { ToggleEnforceSSO } from "~/components/dashboard/settings/servers/actions/toggle-enforce-sso";
import { ToggleRemoteServersOnly } from "~/components/dashboard/settings/servers/actions/toggle-remote-servers-only";
import { EnterpriseFeatureGate } from "~/components/proprietary/enterprise-feature-gate";
import { ForwardAuthServers } from "~/components/proprietary/sso/forward-auth-servers";
import { SSOSettings } from "~/components/proprietary/sso/sso-settings";
import { api } from "~/utils/api";

export function SsoSection() {
	const { data: isCloud } = api.settings.isCloud.useQuery();

	return (
		<div className="flex flex-col gap-9">
			<EnterpriseFeatureGate
				lockedProps={{
					title: "Enterprise SSO",
					description:
						"Single sign-on (SSO) with OIDC and SAML is part of Dokploy Enterprise. Add a valid license to configure it.",
					ctaLabel: "Go to License",
				}}
			>
				<SSOSettings />
			</EnterpriseFeatureGate>
			<EnterpriseFeatureGate
				lockedProps={{
					title: "Application Authentication",
					description:
						"Protect deployed applications behind an OIDC SSO gate (oauth2-proxy). Part of Dokploy Enterprise.",
					ctaLabel: "Go to License",
				}}
			>
				<ForwardAuthServers />
			</EnterpriseFeatureGate>
			{isCloud === false && (
				<section className="flex flex-col gap-3.5">
					<div className="flex flex-col gap-1">
						<h2 className="text-base font-semibold">
							Self-hosted Restrictions
						</h2>
						<p className="text-[13px] text-v2-muted">
							Control deployment targets and authentication behavior.
						</p>
					</div>
					<EnterpriseFeatureGate
						lockedProps={{
							title: "Self-hosted Restrictions",
							description:
								"Deployment and authentication restrictions are part of Dokploy Enterprise. Add a valid license to configure them.",
							ctaLabel: "Go to License",
						}}
					>
						<div className="flex flex-col gap-4 border border-v2-line-2 bg-v2-surface p-[22px]">
							<ToggleRemoteServersOnly />
							<ToggleEnforceSSO />
						</div>
					</EnterpriseFeatureGate>
				</section>
			)}
		</div>
	);
}
