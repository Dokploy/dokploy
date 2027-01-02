import { TagIcon, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	ListToolbar,
	Row,
	RowList,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { HandleTag } from "./handle-tag";

export const TagManager = () => {
	const utils = api.useUtils();
	const { data: tags, isPending } = api.tag.all.useQuery();
	const { mutateAsync: deleteTag, isPending: isRemoving } =
		api.tag.remove.useMutation();
	const { data: permissions } = api.user.getPermissions.useQuery();

	if (isPending) return <ListLoader />;

	if (!tags?.length) {
		return (
			<EmptyState
				icon={TagIcon}
				title="No tags yet"
				description="Create a tag to group and filter your projects."
				action={permissions?.tag.create && <HandleTag />}
			/>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			<ListToolbar count={tags.length} noun="tag">
				{permissions?.tag.create && <HandleTag />}
			</ListToolbar>
			<RowList>
				{tags.map((tag) => (
					<Row
						nowrap
						key={tag.tagId}
						title={
							<>
								<span
									className="size-2 shrink-0 rounded-full bg-muted-foreground"
									style={tag.color ? { backgroundColor: tag.color } : undefined}
								/>
								<span className="truncate">{tag.name}</span>
							</>
						}
						status={
							tag.color && (
								<span className="font-mono text-xs text-muted-foreground/70">
									{tag.color}
								</span>
							)
						}
						actions={
							<>
								{permissions?.tag.update && <HandleTag tagId={tag.tagId} />}
								{permissions?.tag.delete && (
									<DialogAction
										title="Delete tag"
										description={`"${tag.name}" will be removed from every project.`}
										type="destructive"
										onClick={async () => {
											await deleteTag({ tagId: tag.tagId })
												.then(async () => {
													await utils.tag.all.invalidate();
													toast.success("Tag deleted");
												})
												.catch(() => {
													toast.error("Error deleting tag");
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
