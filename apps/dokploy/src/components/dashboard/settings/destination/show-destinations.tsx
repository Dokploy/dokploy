import { FolderUp, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	ListToolbar,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { HandleDestinations } from "./handle-destinations";
import { ToggleS3EnvAuth } from "./toggle-s3-env-auth";

export const ShowDestinations = () => {
	const { data, isPending, refetch } = api.destination.all.useQuery();
	const { mutateAsync, isPending: isRemoving } =
		api.destination.remove.useMutation();
	const { data: permissions } = api.user.getPermissions.useQuery();

	if (isPending) return <ListLoader />;

	const addButton = permissions?.destination.create && <HandleDestinations />;

	if (!data?.length) {
		return (
			<div className="flex flex-col gap-4">
				<ToggleS3EnvAuth />
				<StackedCard title="Destinations" className="p-0">
					<EmptyState
						icon={FolderUp}
						title="No S3 destinations yet"
						description="Add an S3-compatible bucket to store database and volume backups."
						action={addButton}
					/>
				</StackedCard>
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			<ToggleS3EnvAuth />
			<ListToolbar count={data.length} noun="destination">
				{addButton}
			</ListToolbar>
			<RowList>
				{data.map((destination) => (
					<Row
						key={destination.destinationId}
						title={<span className="truncate">{destination.name}</span>}
						meta={[
							destination.provider,
							destination.bucket,
							destination.endpoint,
						]
							.filter(Boolean)
							.join(" · ")}
						status={
							destination.encryptionEnabled && (
								<StatusPill tone="success">Encrypted</StatusPill>
							)
						}
						actions={
							<>
								<HandleDestinations destinationId={destination.destinationId} />
								{permissions?.destination.delete && (
									<DialogAction
										title="Delete destination"
										description={
											destination.encryptionKey === null
												? `Delete ${destination.name}?`
												: "This deletes the only copy of the encryption key stored in Dokploy. Encrypted backups can't be restored without it, so make sure it's stored elsewhere."
										}
										type="destructive"
										onClick={async () => {
											await mutateAsync({
												destinationId: destination.destinationId,
											})
												.then(() => {
													toast.success("Destination deleted");
													refetch();
												})
												.catch(() => {
													toast.error("Error deleting destination");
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
