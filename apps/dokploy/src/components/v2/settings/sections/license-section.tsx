import { LicenseKeySettings } from "~/components/proprietary/license-keys/license-key";
import { Card } from "~/components/ui/card";

export function LicenseSection() {
	return (
		<Card className="bg-sidebar p-1.5 sm:p-2.5">
			<div className="bg-background p-4 shadow-md sm:p-6">
				<LicenseKeySettings />
			</div>
		</Card>
	);
}
