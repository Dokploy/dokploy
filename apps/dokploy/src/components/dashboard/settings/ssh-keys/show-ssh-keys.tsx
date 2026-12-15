import { formatDistanceToNow } from "date-fns";
import { KeyRound, Trash2 } from "lucide-react";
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
import { HandleSSHKeys } from "./handle-ssh-keys";

export const ShowDestinations = () => {
	const { data, isPending, refetch } = api.sshKey.all.useQuery();
	const { mutateAsync, isPending: isRemoving } =
		api.sshKey.remove.useMutation();
	const { data: permissions } = api.user.getPermissions.useQuery();

	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar  p-1.5 sm:p-2.5 rounded-xl  max-w-5xl mx-auto">
				<div className="rounded-xl bg-background shadow-md ">
					<CardHeader className="">
						<CardTitle className="text-xl flex flex-row gap-2">
							<KeyRound className="size-6 text-muted-foreground self-center" />
							SSH Keys
						</CardTitle>
						<CardDescription>
							Create and manage SSH Keys, you can use them to access your
							servers, git private repositories, and more.
						</CardDescription>
					</CardHeader>
					<CardContent className="px-3 sm:px-6 space-y-2 py-8 border-t">
						{isPending ? (
							<ListLoader />
						) : (
							<>
								{data?.length === 0 ? (
									<EmptyState
										icon={KeyRound}
										title="No SSH keys yet"
										description="Add an SSH key to connect to remote servers and private repositories."
										action={permissions?.sshKeys.create && <HandleSSHKeys />}
									/>
								) : (
									<div className="flex flex-col gap-4">
										<ListToolbar count={data?.length ?? 0} noun="SSH key">
											{permissions?.sshKeys.create && <HandleSSHKeys />}
										</ListToolbar>
										<ListTable columns={["Name", "Created", ""]}>
											{data?.map((sshKey) => (
												<tr key={sshKey.sshKeyId} className={LIST_ROW}>
													<td className={LIST_TD}>
														<span className="font-medium text-foreground">
															{sshKey.name}
														</span>
														{sshKey.description && (
															<span className="mt-0.5 block text-xs text-muted-foreground">
																{sshKey.description}
															</span>
														)}
													</td>
													<td className={`${LIST_TD} text-muted-foreground`}>
														{formatDistanceToNow(new Date(sshKey.createdAt), {
															addSuffix: true,
														})}
													</td>
													<td className={`${LIST_TD} whitespace-nowrap`}>
														<div className="flex items-center justify-end gap-1">
															<HandleSSHKeys sshKeyId={sshKey.sshKeyId} />
															{permissions?.sshKeys.delete && (
																<DialogAction
																	title="Delete SSH Key"
																	description="Are you sure you want to delete this SSH Key?"
																	type="destructive"
																	onClick={async () => {
																		await mutateAsync({
																			sshKeyId: sshKey.sshKeyId,
																		})
																			.then(() => {
																				toast.success(
																					"SSH Key deleted successfully",
																				);
																				refetch();
																			})
																			.catch(() => {
																				toast.error("Error deleting SSH Key");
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
