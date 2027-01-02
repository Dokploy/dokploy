import { FlaskConical, Mail, Power, PowerOff, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	StatusPill,
} from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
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

	const setEnterpriseFeatures = async (next: boolean) => {
		try {
			await updateEnterpriseSettings({ enableEnterpriseFeatures: next });
			await utils.licenseKey.getEnterpriseSettings.invalidate();
			toast.success(
				next ? "Enterprise features enabled" : "Enterprise features disabled",
			);
		} catch (error) {
			console.error(error);
			toast.error("Failed to update enterprise features");
		}
	};

	if (isCheckingLicenseKey) return <ListLoader rows={2} />;

	if (!enabled) {
		return (
			<StackedCard title="Enterprise" className="p-0">
				<EmptyState
					icon={ShieldCheck}
					title="Enterprise features are off"
					description="SSO, audit logs, custom roles, whitelabeling and more. Turn them on, then add your license key."
					action={
						<>
							<Button
								size="sm"
								onClick={() => setEnterpriseFeatures(true)}
								isLoading={isSaving}
								disabled={isPending || isDeactivating}
							>
								<Power />
								Turn on
							</Button>
							<Button asChild variant="ghost" size="sm">
								<a
									href="https://dokploy.com/contact"
									target="_blank"
									rel="noreferrer"
								>
									<Mail />
									Contact us
								</a>
							</Button>
						</>
					}
				/>
			</StackedCard>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			<div className="divide-y divide-border app-sheet">
				<div className="flex items-center justify-between gap-4 px-4 py-3">
					<div className="min-w-0">
						<p className="m-0 text-sm font-medium">Enterprise features</p>
						<p className="m-0 text-xs text-muted-foreground">
							Turn off to hide SSO, audit logs, whitelabeling and other
							Enterprise settings.
						</p>
					</div>
					<Switch
						checked={enabled}
						disabled={isPending || isSaving || isDeactivating}
						onCheckedChange={setEnterpriseFeatures}
					/>
				</div>
				<div className="flex flex-col gap-2 px-4 py-3">
					<div className="flex items-center justify-between gap-2">
						<label className="text-sm font-medium" htmlFor="licenseKey">
							License key
						</label>
						{haveValidLicenseKey && (
							<StatusPill tone="success">Active</StatusPill>
						)}
					</div>
					<div className="flex flex-col gap-2 sm:flex-row">
						<Input
							id="licenseKey"
							type="password"
							autoComplete="off"
							placeholder="Your enterprise license key"
							value={licenseKey}
							onChange={(e) => setLicenseKey(e.target.value)}
							className="font-mono"
						/>
						<div className="flex shrink-0 gap-2 max-sm:*:flex-1">
							{haveValidLicenseKey ? (
								<>
									<Button
										variant="outline"
										disabled={isSaving || isDeactivating}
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
										<FlaskConical />
										Validate
									</Button>
									<DialogAction
										type="destructive"
										title="Deactivate license key"
										description="Enterprise features stop working until you activate a key again."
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
										disabled={isDeactivating}
									>
										<Button variant="destructive" isLoading={isDeactivating}>
											<PowerOff />
											Deactivate
										</Button>
									</DialogAction>
								</>
							) : (
								<Button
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
									<Power />
									Activate
								</Button>
							)}
						</div>
					</div>
				</div>
			</div>
			<p className="m-0 text-xs text-muted-foreground">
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
		</div>
	);
}
