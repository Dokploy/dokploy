import { Database, FolderUp, Lock, Trash2 } from "lucide-react";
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
import { HandleDestinations } from "./handle-destinations";

export const ShowDestinations = () => {
	const { data, isPending, refetch } = api.destination.all.useQuery();
	const { mutateAsync, isPending: isRemoving } =
		api.destination.remove.useMutation();
	const { data: permissions } = api.user.getPermissions.useQuery();
	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar  p-1.5 sm:p-2.5 rounded-xl  max-w-5xl mx-auto">
				<div className="rounded-xl bg-background shadow-md ">
					<CardHeader className="">
						<CardTitle className="text-xl flex flex-row gap-2">
							<Database className="size-6 text-muted-foreground self-center" />
							S3 Destinations
						</CardTitle>
						<CardDescription>
							Add your providers like AWS S3, Cloudflare R2, Wasabi,
							DigitalOcean Spaces etc.
						</CardDescription>
					</CardHeader>
					<CardContent className="px-3 sm:px-6 space-y-2 py-8 border-t">
						{isPending ? (
							<ListLoader />
						) : (
							<>
								{data?.length === 0 ? (
									<EmptyState
										icon={FolderUp}
										title="No S3 destinations yet"
										description="Add an S3-compatible bucket to store your database and volume backups."
										action={
											permissions?.destination.create && <HandleDestinations />
										}
									/>
								) : (
									<div className="flex flex-col gap-4">
										<ListToolbar count={data?.length ?? 0} noun="destination">
											{permissions?.destination.create && (
												<HandleDestinations />
											)}
										</ListToolbar>
										<ListTable columns={["Name", "Encryption", "Created", ""]}>
											{data?.map((destination) => (
												<tr
													key={destination.destinationId}
													className={LIST_ROW}
												>
													<td className={LIST_TD}>
														<span className="font-medium text-foreground">
															{destination.name}
														</span>
													</td>
													<td className={`${LIST_TD} text-muted-foreground`}>
														{destination.encryptionEnabled ? (
															<span className="flex items-center gap-1.5">
																<Lock className="size-3.5" />
																Encrypted
															</span>
														) : (
															"None"
														)}
													</td>
													<td className={`${LIST_TD} text-muted-foreground`}>
														{new Date(
															destination.createdAt,
														).toLocaleDateString()}
													</td>
													<td className={`${LIST_TD} whitespace-nowrap`}>
														<div className="flex items-center justify-end gap-1">
															<HandleDestinations
																destinationId={destination.destinationId}
															/>
															{permissions?.destination.delete && (
																<DialogAction
																	title="Delete Destination"
																	description={
																		destination.encryptionKey === null
																			? "Are you sure you want to delete this destination?"
																			: "This destination has an encryption key. Deleting it removes the only copy of the key stored in Dokploy, and encrypted backups cannot be restored without it. Make sure the key is stored elsewhere."
																	}
																	type="destructive"
																	onClick={async () => {
																		await mutateAsync({
																			destinationId: destination.destinationId,
																		})
																			.then(() => {
																				toast.success(
																					"Destination deleted successfully",
																				);
																				refetch();
																			})
																			.catch(() => {
																				toast.error(
																					"Error deleting destination",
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
