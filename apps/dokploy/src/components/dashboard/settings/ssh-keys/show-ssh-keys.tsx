import { formatDistanceToNow } from "date-fns";
import { KeyRound, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	ListToolbar,
	Row,
	RowList,
} from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { HandleSSHKeys } from "./handle-ssh-keys";

export const ShowDestinations = () => {
	const { data, isPending, refetch } = api.sshKey.all.useQuery();
	const { mutateAsync, isPending: isRemoving } =
		api.sshKey.remove.useMutation();
	const { data: permissions } = api.user.getPermissions.useQuery();

	if (isPending) return <ListLoader />;

	if (!data?.length) {
		return (
			<StackedCard title="SSH keys" className="p-0">
				<EmptyState
					icon={KeyRound}
					title="No SSH keys yet"
					description="Add one to reach remote servers and private repositories."
					action={permissions?.sshKeys.create && <HandleSSHKeys />}
				/>
			</StackedCard>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			<ListToolbar count={data.length} noun="SSH key">
				{permissions?.sshKeys.create && <HandleSSHKeys />}
			</ListToolbar>
			<RowList>
				{data.map((sshKey) => (
					<Row
						key={sshKey.sshKeyId}
						title={<span className="truncate">{sshKey.name}</span>}
						meta={[
							sshKey.description,
							`Created ${formatDistanceToNow(new Date(sshKey.createdAt), {
								addSuffix: true,
							})}`,
						]
							.filter(Boolean)
							.join(" · ")}
						actions={
							<>
								<HandleSSHKeys sshKeyId={sshKey.sshKeyId} />
								{permissions?.sshKeys.delete && (
									<DialogAction
										title="Delete SSH key"
										description={`Delete ${sshKey.name}? Servers and repositories using it will stop connecting.`}
										type="destructive"
										onClick={async () => {
											await mutateAsync({ sshKeyId: sshKey.sshKeyId })
												.then(() => {
													toast.success("SSH key deleted");
													refetch();
												})
												.catch(() => {
													toast.error("Error deleting SSH key");
												});
										}}
									>
										<Button
											variant="ghost"
											size="icon-sm"
											className="text-muted-foreground hover:text-destructive"
											aria-label="Delete"
											isLoading={isRemoving}
										>
											<Trash2 className="size-3.5" />
										</Button>
									</DialogAction>
								)}
							</>
						}
					/>
				))}
			</RowList>
		</div>
	);
};
