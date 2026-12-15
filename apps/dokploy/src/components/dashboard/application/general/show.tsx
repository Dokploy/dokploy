import { toast } from "sonner";
import { ShowProviderForm } from "~/components/dashboard/application/general/generic/show";
import { SwitchRow } from "~/components/shared/switch-row";
import { api } from "~/utils/api";

interface Props {
	applicationId: string;
}

export const ShowGeneralApplication = ({ applicationId }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data, refetch } = api.application.one.useQuery(
		{ applicationId },
		{ enabled: !!applicationId },
	);
	const { mutateAsync: update } = api.application.update.useMutation();

	const toggle = async (
		field: "autoDeploy" | "cleanCache",
		value: boolean,
		label: string,
	) => {
		await update({ applicationId, [field]: value })
			.then(async () => {
				toast.success(`${label} updated`);
				await refetch();
			})
			.catch(() => toast.error(`Error updating ${label.toLowerCase()}`));
	};

	return (
		<>
			{permissions?.service.create && (
				<div className="grid overflow-hidden rounded-lg border sm:grid-cols-2">
					<SwitchRow
						label="Autodeploy"
						description="Deploy on every push to the branch."
						checked={data?.autoDeploy ?? false}
						onCheckedChange={(value) =>
							toggle("autoDeploy", value, "Autodeploy")
						}
					/>
					<SwitchRow
						label="Clean cache"
						description="Build without the Docker cache."
						checked={data?.cleanCache ?? false}
						onCheckedChange={(value) =>
							toggle("cleanCache", value, "Clean cache")
						}
						className="max-sm:border-t sm:border-l"
					/>
				</div>
			)}
			<ShowProviderForm applicationId={applicationId} />
		</>
	);
};
