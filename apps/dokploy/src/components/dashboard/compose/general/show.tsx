import copy from "copy-to-clipboard";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { SwitchRow } from "~/components/shared/switch-row";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { ShowProviderFormCompose } from "./generic/show";

interface Props {
	composeId: string;
}

export const ShowGeneralCompose = ({ composeId }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data, refetch } = api.compose.one.useQuery(
		{ composeId },
		{ enabled: !!composeId },
	);
	const { mutateAsync: update } = api.compose.update.useMutation();

	return (
		<>
			{permissions?.service.create && data && data.sourceType !== "raw" && (
				<div className="overflow-hidden rounded-lg border bg-card">
					<SwitchRow
						label="Autodeploy"
						description={
							data.sourceType === "git"
								? "Deploy when your repository's webhook reports a push. Requires manual webhook setup."
								: "Deploy on every push to the branch."
						}
						checked={data?.autoDeploy ?? false}
						onCheckedChange={async (autoDeploy) => {
							await update({ composeId, autoDeploy })
								.then(async () => {
									toast.success("Autodeploy updated");
									await refetch();
								})
								.catch(() => toast.error("Error updating autodeploy"));
						}}
						action={
							data.sourceType === "git" && data?.refreshToken ? (
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => {
										copy(
											`${window.location.origin}/api/deploy/compose/${data.refreshToken}`,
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
				</div>
			)}
			<ShowProviderFormCompose composeId={composeId} />
		</>
	);
};
