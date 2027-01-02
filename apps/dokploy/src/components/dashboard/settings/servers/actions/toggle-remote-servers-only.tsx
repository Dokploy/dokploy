import { toast } from "sonner";
import { SwitchRow } from "~/components/dashboard/application/schedules/schedule-fields";
import { api } from "~/utils/api";

export const ToggleRemoteServersOnly = () => {
	const { data, refetch } = api.settings.getWebServerSettings.useQuery();
	const { mutateAsync } = api.settings.updateRemoteServersOnly.useMutation();

	const handleToggle = async (checked: boolean) => {
		try {
			await mutateAsync({ remoteServersOnly: checked });
			await refetch();
			toast.success("Remote Servers Only updated");
		} catch {
			toast.error("Error updating Remote Servers Only");
		}
	};

	return (
		<SwitchRow
			title="Remote servers only"
			description="Services must deploy to a remote server, never to the Dokploy host."
			checked={!!data?.remoteServersOnly}
			onCheckedChange={handleToggle}
		/>
	);
};
