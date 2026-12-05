import { EnterpriseFeatureGate } from "~/components/proprietary/enterprise-feature-gate";
import { WhitelabelingSettings } from "~/components/proprietary/whitelabeling/whitelabeling-settings";

export function WhitelabelingSection() {
	return (
		<div className="border border-v2-line-2 bg-v2-surface p-4 sm:p-6">
			<EnterpriseFeatureGate
				lockedProps={{
					title: "Enterprise Whitelabeling",
					description:
						"Whitelabeling allows you to fully customize logos, colors, CSS, error pages, and more. Add a valid license to configure it.",
					ctaLabel: "Go to License",
				}}
			>
				<WhitelabelingSettings />
			</EnterpriseFeatureGate>
		</div>
	);
}
