import { ToggleEnforceSSO } from "~/components/dashboard/settings/servers/actions/toggle-enforce-sso";
import { ToggleRemoteServersOnly } from "~/components/dashboard/settings/servers/actions/toggle-remote-servers-only";
import { EnterpriseFeatureGate } from "~/components/proprietary/enterprise-feature-gate";
import { ForwardAuthServers } from "~/components/proprietary/sso/forward-auth-servers";
import { SSOSettings } from "~/components/proprietary/sso/sso-settings";
import { StackedCard } from "~/components/shared/stacked-card";
import { api } from "~/utils/api";

export function SsoSection() {
	const { data: isCloud } = api.settings.isCloud.useQuery();

	return (
		<EnterpriseFeatureGate
			lockedProps={{
				title: "Single sign-on",
				description:
					"OIDC and SAML sign-in, SCIM provisioning and app authentication are part of Dokploy Enterprise.",
			}}
		>
			<div className="flex flex-col gap-4">
				<SSOSettings />
				<ForwardAuthServers />
				{isCloud === false && (
					<StackedCard
						title="Restrictions"
						description="Limit where services deploy and how members sign in."
						className="divide-y divide-border p-0"
					>
						<ToggleRemoteServersOnly />
						<ToggleEnforceSSO />
					</StackedCard>
				)}
			</div>
		</EnterpriseFeatureGate>
	);
}
