import { EnterpriseFeatureGate } from "~/components/proprietary/enterprise-feature-gate";
import { WhitelabelingSettings } from "~/components/proprietary/whitelabeling/whitelabeling-settings";
import { Card } from "~/components/ui/card";

export function WhitelabelingSection() {
	return (
		<Card className="bg-sidebar p-1.5 sm:p-2.5">
			<div className="bg-background p-4 shadow-md sm:p-6">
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
		</Card>
	);
}
