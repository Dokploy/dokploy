import { toast } from "sonner";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";
import { SignInRequirementSettings } from "./sign-in-requirement-settings";

export const SecuritySettings = () => {
	const { data: organization, refetch } = api.organization.active.useQuery();
	const { mutateAsync, isPending } =
		api.organization.updateSensitiveActionVerification.useMutation();

	const handleToggle = async (enabled: boolean) => {
		try {
			await mutateAsync({ enabled });
			await refetch();
			toast.success(
				enabled
					? "Identity verification enabled"
					: "Identity verification disabled",
			);
		} catch (error) {
			toast.error(
				error instanceof Error
					? error.message
					: "Error updating identity verification",
			);
		}
	};

	return (
		<div className="divide-y divide-border rounded-lg border border-border">
			<div className="flex items-center justify-between gap-6 px-4 py-3">
				<div className="flex min-w-0 flex-col gap-0.5">
					<Label htmlFor="sensitive-action-verification">
						Verify identity for sensitive actions
					</Label>
					<p className="text-xs text-muted-foreground">
						Confirm with password, passkey or a new sign-in before deleting
						resources or changing access. Lasts 5 minutes; API keys are not
						affected.
					</p>
				</div>
				<Switch
					id="sensitive-action-verification"
					checked={!!organization?.requireSensitiveActionVerification}
					onCheckedChange={handleToggle}
					disabled={isPending || !organization}
				/>
			</div>
			<SignInRequirementSettings />
		</div>
	);
};
