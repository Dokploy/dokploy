import { Package, Trash2 } from "lucide-react";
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
import { HandleRegistry } from "./handle-registry";

export const ShowRegistry = () => {
	const { mutateAsync, isPending: isRemoving } =
		api.registry.remove.useMutation();
	const { data, isPending, refetch } = api.registry.all.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

	if (isPending) return <ListLoader />;

	const addButton = permissions?.registry.create && <HandleRegistry />;

	if (!data?.length) {
		return (
			<StackedCard title="Registries" className="p-0">
				<EmptyState
					icon={Package}
					title="No registries yet"
					description="Add a registry to pull private images and push your builds."
					action={addButton}
				/>
			</StackedCard>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			<ListToolbar count={data.length} noun="registry" plural="registries">
				{addButton}
			</ListToolbar>
			<RowList>
				{data.map((registry) => (
					<Row
						key={registry.registryId}
						title={<span className="truncate">{registry.registryName}</span>}
						meta={[
							registry.registryUrl || "Docker Hub",
							registry.username,
							registry.imagePrefix,
						]
							.filter(Boolean)
							.join(" · ")}
						actions={
							<>
								<HandleRegistry registryId={registry.registryId} />
								{permissions?.registry.delete && (
									<DialogAction
										title="Delete registry"
										description={`Delete ${registry.registryName}? Services using it can no longer pull private images.`}
										type="destructive"
										onClick={async () => {
											await mutateAsync({ registryId: registry.registryId })
												.then(() => {
													toast.success("Registry deleted");
													refetch();
												})
												.catch(() => {
													toast.error("Error deleting registry");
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
