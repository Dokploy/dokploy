import { Package, Trash2 } from "lucide-react";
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
import { HandleRegistry } from "./handle-registry";

export const ShowRegistry = () => {
	const { mutateAsync, isPending: isRemoving } =
		api.registry.remove.useMutation();
	const { data, isPending, refetch } = api.registry.all.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar  p-1.5 sm:p-2.5 rounded-xl  max-w-5xl mx-auto">
				<div className="rounded-xl bg-background shadow-md ">
					<CardHeader className="">
						<CardTitle className="text-xl flex flex-row gap-2">
							<Package className="size-6 text-muted-foreground self-center" />
							Docker Registry
						</CardTitle>
						<CardDescription>
							Manage your Docker Registry configurations
						</CardDescription>
					</CardHeader>
					<CardContent className="px-3 sm:px-6 space-y-2 py-8 border-t">
						{isPending ? (
							<ListLoader />
						) : (
							<>
								{data?.length === 0 ? (
									<EmptyState
										icon={Package}
										title="No registries yet"
										description="Add a Docker registry to pull private images and push your builds."
										action={permissions?.registry.create && <HandleRegistry />}
									/>
								) : (
									<div className="flex flex-col gap-4">
										<ListToolbar
											count={data?.length ?? 0}
											noun="registry"
											plural="registries"
										>
											{permissions?.registry.create && <HandleRegistry />}
										</ListToolbar>
										<ListTable columns={["Name", "URL", ""]}>
											{data?.map((registry) => (
												<tr key={registry.registryId} className={LIST_ROW}>
													<td className={LIST_TD}>
														<span className="font-medium text-foreground">
															{registry.registryName}
														</span>
													</td>
													<td className={`${LIST_TD} text-muted-foreground`}>
														{registry.registryUrl || "—"}
													</td>
													<td className={`${LIST_TD} whitespace-nowrap`}>
														<div className="flex items-center justify-end gap-1">
															<HandleRegistry
																registryId={registry.registryId}
															/>
															{permissions?.registry.delete && (
																<DialogAction
																	title="Delete Registry"
																	description="Are you sure you want to delete this registry configuration?"
																	type="destructive"
																	onClick={async () => {
																		await mutateAsync({
																			registryId: registry.registryId,
																		})
																			.then(() => {
																				toast.success(
																					"Registry configuration deleted successfully",
																				);
																				refetch();
																			})
																			.catch(() => {
																				toast.error(
																					"Error deleting registry configuration",
																				);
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
