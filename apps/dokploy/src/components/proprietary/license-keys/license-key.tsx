import { Loader2, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";

export function LicenseKeySettings() {
	const utils = api.useUtils();
	const { data, isPending } = api.licenseKey.getEnterpriseSettings.useQuery();
	const { mutateAsync: updateEnterpriseSettings, isPending: isSaving } =
		api.licenseKey.updateEnterpriseSettings.useMutation();
	const { mutateAsync: activateLicenseKey, isPending: isActivating } =
		api.licenseKey.activate.useMutation();
	const { mutateAsync: validateLicenseKey, isPending: isValidating } =
		api.licenseKey.validate.useMutation();
	const { mutateAsync: deactivateLicenseKey, isPending: isDeactivating } =
		api.licenseKey.deactivate.useMutation();
	const { data: haveValidLicenseKey, isPending: isCheckingLicenseKey } =
		api.licenseKey.haveValidLicenseKey.useQuery();
	const [licenseKey, setLicenseKey] = useState("");

	useEffect(() => {
		if (data?.licenseKey) {
			setLicenseKey(data.licenseKey);
		}
	}, [data?.licenseKey]);

	const enabled = !!data?.enableEnterpriseFeatures;

	return (
		<div className="flex flex-col gap-4 rounded-xl border p-5">
			{isCheckingLicenseKey ? (
				<div className="flex items-center gap-2 justify-center min-h-[25vh]">
					<Loader2 className="size-6 text-muted-foreground animate-spin" />
					<span className="text-sm text-muted-foreground">
						Checking license key...
					</span>
				</div>
			) : (
				<>
					{enabled && (
						<div className="flex items-center justify-between gap-4 border-b pb-4">
							<div className="flex flex-col gap-0.5">
								<span className="text-sm font-medium">Enterprise features</span>
								<span className="text-[13px] text-muted-foreground">
									Turn off to hide SSO, audit logs, whitelabeling and other
									Enterprise settings.
								</span>
							</div>
							<Switch
								checked={enabled}
								disabled={isPending || isSaving || isDeactivating}
								onCheckedChange={async (next) => {
									try {
										await updateEnterpriseSettings({
											enableEnterpriseFeatures: next,
										});
										await utils.licenseKey.getEnterpriseSettings.invalidate();
										toast.success("Enterprise features updated");
									} catch (error) {
										console.error(error);
										toast.error("Failed to update enterprise features");
									}
								}}
							/>
						</div>
					)}
					{enabled ? (
						<>
							<div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
								<div className="">
									<label
										className="text-sm font-medium mb-2 flex"
										htmlFor="licenseKey"
									>
										License Key
									</label>
									<Input
										id="licenseKey"
										type="password"
										autoComplete="off"
										placeholder="Enter your enterprise license key"
										value={licenseKey}
										onChange={(e) => setLicenseKey(e.target.value)}
									/>
								</div>
								<div className="md:justify-self-end flex gap-2">
									{haveValidLicenseKey && (
										<DialogAction
											type="destructive"
											title="Deactivate License Key"
											description="Are you sure you want to deactivate this license key? This will disable enterprise features."
											onClick={async () => {
												try {
													await deactivateLicenseKey();
													await utils.licenseKey.getEnterpriseSettings.invalidate();
													await utils.licenseKey.haveValidLicenseKey.invalidate();
													setLicenseKey("");
													toast.success("License key deactivated");
												} catch (error) {
													console.error(error);
													toast.error(
														error instanceof Error
															? error.message
															: "Failed to deactivate license key",
													);
												}
											}}
											disabled={isDeactivating || !haveValidLicenseKey}
										>
											<Button
												variant="destructive"
												disabled={isDeactivating || !haveValidLicenseKey}
												isLoading={isDeactivating}
											>
												Deactivate
											</Button>
										</DialogAction>
									)}
									{haveValidLicenseKey && (
										<Button
											variant="outline"
											disabled={
												isSaving || isCheckingLicenseKey || isDeactivating
											}
											isLoading={isValidating}
											onClick={async () => {
												try {
													const valid = await validateLicenseKey();
													if (valid) {
														toast.success("License key is valid");
													} else {
														toast.error("License key is invalid");
													}
												} catch (error) {
													console.error(error);
													toast.error(
														error instanceof Error
															? error.message
															: "Failed to validate license key",
													);
												}
											}}
										>
											Validate
										</Button>
									)}
									{!haveValidLicenseKey && (
										<Button
											variant="secondary"
											disabled={
												isSaving ||
												isValidating ||
												isDeactivating ||
												!licenseKey.trim()
											}
											isLoading={isActivating}
											onClick={async () => {
												try {
													await activateLicenseKey({ licenseKey });
													await utils.licenseKey.getEnterpriseSettings.invalidate();
													await utils.licenseKey.haveValidLicenseKey.invalidate();
													toast.success("License key activated");
												} catch (error) {
													console.error(error);
													toast.error(
														error instanceof Error
															? error.message
															: "Failed to activate license key",
													);
												}
											}}
										>
											Activate
										</Button>
									)}
								</div>
							</div>
							<p className="text-[13px] text-muted-foreground">
								Don't have a license key?{" "}
								<a
									href="https://dokploy.com/contact"
									target="_blank"
									rel="noreferrer"
									className="text-foreground underline underline-offset-4"
								>
									Contact us
								</a>
							</p>
						</>
					) : (
						<div className="flex flex-col items-center gap-4 py-10 text-center">
							<div className="flex size-11 items-center justify-center rounded-lg border bg-card shadow-xs">
								<ShieldCheck className="size-[18px] text-muted-foreground" />
							</div>
							<div className="flex max-w-md flex-col items-center gap-1.5">
								<span className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
									Enterprise
								</span>
								<span className="text-base font-medium">
									Unlock Enterprise features
								</span>
								<span className="text-[13px] leading-relaxed text-muted-foreground">
									SSO, audit logs, custom roles, whitelabeling and more. Enable
									them, then add your license key.
								</span>
							</div>
							<div className="flex items-center gap-2 pt-1">
								<Button
									size="sm"
									onClick={async () => {
										try {
											await updateEnterpriseSettings({
												enableEnterpriseFeatures: true,
											});
											await utils.licenseKey.getEnterpriseSettings.invalidate();
											toast.success("Enterprise features enabled");
										} catch (error) {
											console.error(error);
											toast.error("Failed to enable enterprise features");
										}
									}}
									isLoading={isSaving}
									disabled={isPending || isDeactivating}
								>
									Enable Enterprise features
								</Button>
								<Button asChild variant="ghost" size="sm">
									<a
										href="https://dokploy.com/contact"
										target="_blank"
										rel="noreferrer"
									>
										Contact us ↗
									</a>
								</Button>
							</div>
						</div>
					)}
				</>
			)}
		</div>
	);
}
