import { EnterpriseFeatureGate } from "~/components/proprietary/enterprise-feature-gate";
import { WhitelabelingSettings } from "~/components/proprietary/whitelabeling/whitelabeling-settings";

export function WhitelabelingSection() {
	return (
		<EnterpriseFeatureGate
			lockedProps={{
				title: "Whitelabeling",
				description:
					"Use your own logos, colors, CSS and error pages. Add a valid license to configure it.",
			}}
		>
			<WhitelabelingSettings />
		</EnterpriseFeatureGate>
	);
}
