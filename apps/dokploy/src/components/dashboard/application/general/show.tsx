import { toast } from "sonner";
import { ShowProviderForm } from "~/components/dashboard/application/general/generic/show";
import { SwitchRow } from "~/components/shared/switch-row";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useServiceMutation, useServiceQuery } from "~/utils/hooks/use-service";

interface Props {
	applicationId: string;
}

export const ShowGeneralApplication = ({ applicationId }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data, refetch } = useServiceQuery(applicationId);
	const { mutateAsync: update } = useServiceMutation("update");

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
				<div
					className={cn(
						"grid overflow-hidden rounded-lg border",
						data?.sourceType !== "drop" && "sm:grid-cols-2",
					)}
				>
					{data?.sourceType !== "drop" && (
						<SwitchRow
							label="Autodeploy"
							description={
								data?.sourceType === "docker"
									? "Deploy when the registry webhook reports a new image."
									: "Deploy on every push to the branch."
							}
							checked={data?.autoDeploy ?? false}
							onCheckedChange={(value) =>
								toggle("autoDeploy", value, "Autodeploy")
							}
						/>
					)}
					<SwitchRow
						label="Clean cache"
						description="Build without the Docker cache."
						checked={data?.cleanCache ?? false}
						onCheckedChange={(value) =>
							toggle("cleanCache", value, "Clean cache")
						}
						className={cn(
							data?.sourceType !== "drop" && "max-sm:border-t sm:border-l",
						)}
					/>
				</div>
			)}
			<ShowProviderForm applicationId={applicationId} />
		</>
	);
};
