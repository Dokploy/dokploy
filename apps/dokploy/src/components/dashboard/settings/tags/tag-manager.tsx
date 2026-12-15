import { TagIcon, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	LIST_ROW,
	LIST_TD,
	ListLoader,
	ListTable,
	ListToolbar,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import { api } from "~/utils/api";
import { HandleTag } from "./handle-tag";

export const TagManager = () => {
	const utils = api.useUtils();
	const { data: tags, isPending } = api.tag.all.useQuery();
	const { mutateAsync: deleteTag, isPending: isRemoving } =
		api.tag.remove.useMutation();
	const { data: permissions } = api.user.getPermissions.useQuery();

	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar p-1.5 sm:p-2.5 rounded-xl max-w-5xl mx-auto">
				<div className="rounded-xl bg-background shadow-md">
					<CardHeader>
						<CardTitle className="text-xl flex flex-row gap-2">
							<TagIcon className="size-6 text-muted-foreground self-center" />
							Tags
						</CardTitle>
						<CardDescription>
							Create and manage tags to organize your projects
						</CardDescription>
					</CardHeader>
					<CardContent className="px-3 sm:px-6 space-y-2 py-8 border-t">
						{isPending ? (
							<ListLoader />
						) : (
							<>
								{!tags || tags.length === 0 ? (
									<EmptyState
										icon={TagIcon}
										title="No tags yet"
										description="Create a tag to group and filter your projects."
										action={permissions?.tag.create && <HandleTag />}
									/>
								) : (
									<div className="flex flex-col gap-4">
										<ListToolbar count={tags?.length ?? 0} noun="tag">
											{permissions?.tag.create && <HandleTag />}
										</ListToolbar>
										<ListTable columns={["Name", "Color", ""]}>
											{tags.map((tag) => (
												<tr key={tag.tagId} className={LIST_ROW}>
													<td className={LIST_TD}>
														<span className="flex items-center gap-2 font-medium text-foreground">
															<span
																className="size-2 shrink-0 rounded-full bg-muted-foreground"
																style={
																	tag.color
																		? { backgroundColor: tag.color }
																		: undefined
																}
															/>
															{tag.name}
														</span>
													</td>
													<td
														className={`${LIST_TD} text-xs text-muted-foreground`}
													>
														{tag.color || "—"}
													</td>
													<td className={`${LIST_TD} whitespace-nowrap`}>
														<div className="flex items-center justify-end gap-1">
															{permissions?.tag.update && (
																<HandleTag tagId={tag.tagId} />
															)}
															{permissions?.tag.delete && (
																<DialogAction
																	title="Delete Tag"
																	description={`Are you sure you want to delete the tag "${tag.name}"? This will remove the tag from all projects. This action cannot be undone.`}
																	type="destructive"
																	onClick={async () => {
																		await deleteTag({
																			tagId: tag.tagId,
																		})
																			.then(async () => {
																				await utils.tag.all.invalidate();
																				toast.success(
																					"Tag deleted successfully",
																				);
																			})
																			.catch(() => {
																				toast.error("Error deleting tag");
																			});
																	}}
																>
																	<Button
																		variant="ghost"
																		size="icon"
																		className="group hover:bg-red-500/10"
																		isLoading={isRemoving}
																	>
																		<Trash2 className="size-4 text-muted-foreground group-hover:text-red-500" />
																	</Button>
																</DialogAction>
															)}
														</div>
													</td>
												</tr>
											))}
										</ListTable>
									</div>
								)}
							</>
						)}
					</CardContent>
				</div>
			</Card>
		</div>
	);
};
