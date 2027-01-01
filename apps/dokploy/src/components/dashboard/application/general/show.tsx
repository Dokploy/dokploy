import copy from "copy-to-clipboard";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { ShowProviderForm } from "~/components/dashboard/application/general/generic/show";
import { SwitchRow } from "~/components/shared/switch-row";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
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
				<div
					className={cn(
						"grid overflow-hidden rounded-lg border bg-card",
						data?.sourceType !== "drop" && "sm:grid-cols-2",
					)}
				>
					{data?.sourceType !== "drop" && (
						<SwitchRow
							label="Autodeploy"
							description={
								data?.sourceType === "docker"
									? "Deploy when the registry webhook reports a new image."
									: data?.sourceType === "git"
										? "Deploy when your repository's webhook reports a push. Requires manual webhook setup."
										: "Deploy on every push to the branch."
							}
							checked={data?.autoDeploy ?? false}
							onCheckedChange={(value) =>
								toggle("autoDeploy", value, "Autodeploy")
							}
							action={
								data?.sourceType === "git" && data?.refreshToken ? (
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={() => {
											copy(
												`${window.location.origin}/api/deploy/${data.refreshToken}`,
											);
											toast.success("Webhook URL copied");
										}}
									>
										<Copy className="size-4" />
										Copy webhook URL
									</Button>
								) : undefined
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
