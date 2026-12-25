import { ToggleEnforceSSO } from "~/components/dashboard/settings/servers/actions/toggle-enforce-sso";
import { ToggleRemoteServersOnly } from "~/components/dashboard/settings/servers/actions/toggle-remote-servers-only";
import { EnterpriseFeatureGate } from "~/components/proprietary/enterprise-feature-gate";
import { ForwardAuthServers } from "~/components/proprietary/sso/forward-auth-servers";
import { SSOSettings } from "~/components/proprietary/sso/sso-settings";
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
			<div className="flex flex-col gap-10">
				<SSOSettings />
				<ForwardAuthServers />
				{isCloud === false && (
					<div className="flex flex-col gap-3">
						<div>
							<p className="text-sm font-medium">Restrictions</p>
							<p className="text-xs text-muted-foreground">
								Limit where services deploy and how members sign in.
							</p>
						</div>
						<div className="divide-y divide-border rounded-lg border border-border">
							<ToggleRemoteServersOnly />
							<ToggleEnforceSSO />
						</div>
					</div>
				)}
			</div>
		</EnterpriseFeatureGate>
	);
}
