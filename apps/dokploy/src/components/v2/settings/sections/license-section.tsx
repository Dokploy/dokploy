import { LicenseKeySettings } from "~/components/proprietary/license-keys/license-key";

export function LicenseSection() {
	return (
		<div className="border border-v2-line-2 bg-v2-surface p-4 sm:p-6">
			<LicenseKeySettings />
		</div>
	);
}
