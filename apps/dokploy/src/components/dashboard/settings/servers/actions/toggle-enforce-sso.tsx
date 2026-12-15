import { toast } from "sonner";
import { SwitchRow } from "~/components/dashboard/application/schedules/schedule-fields";
import { api } from "~/utils/api";

export const ToggleEnforceSSO = () => {
	const { data, refetch } = api.settings.getWebServerSettings.useQuery();
	const { mutateAsync } = api.settings.updateEnforceSSO.useMutation();

	const handleToggle = async (checked: boolean) => {
		try {
			await mutateAsync({ enforceSSO: checked });
			await refetch();
			toast.success("Enforce SSO updated");
		} catch {
			toast.error("Error updating Enforce SSO");
		}
	};

	return (
		<SwitchRow
			title="Enforce SSO"
			description="Hide the email and password form so members sign in only through SSO."
			checked={!!data?.enforceSSO}
			onCheckedChange={handleToggle}
		/>
	);
};
