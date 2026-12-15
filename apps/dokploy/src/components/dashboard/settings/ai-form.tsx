"use client";

import { BotIcon, Trash2 } from "lucide-react";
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
import { HandleAi } from "./handle-ai";
import { HandleAiProviders } from "./handle-ai-providers";

export const AiForm = () => {
	const { data: aiConfigs, refetch, isPending } = api.ai.getAll.useQuery();
	const { mutateAsync, isPending: isRemoving } = api.ai.delete.useMutation();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: currentUser } = api.user.get.useQuery();

	const isOrgAdmin =
		currentUser?.role === "owner" || currentUser?.role === "admin";

	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar  p-1.5 sm:p-2.5 rounded-xl  max-w-5xl mx-auto">
				<div className="rounded-xl bg-background shadow-md ">
					<CardHeader>
						<CardTitle className="text-xl flex flex-row gap-2">
							<BotIcon className="size-6 text-muted-foreground self-center" />
							AI Settings
						</CardTitle>
						<CardDescription>Manage your AI configurations</CardDescription>
					</CardHeader>
					<CardContent className="px-3 sm:px-6 space-y-2 py-8 border-t">
						{isPending ? (
							<ListLoader />
						) : aiConfigs?.length === 0 ? (
							<EmptyState
								icon={BotIcon}
								title="No AI providers yet"
								description="Connect a model provider to use the AI assistant."
								action={
									<>
										{permissions?.ai.create && <HandleAi />}
										{isOrgAdmin && <HandleAiProviders />}
									</>
								}
							/>
						) : (
							<div className="flex flex-col gap-4">
								<ListToolbar count={aiConfigs?.length ?? 0} noun="provider">
									{isOrgAdmin && <HandleAiProviders />}
									{permissions?.ai.create && <HandleAi />}
								</ListToolbar>
								<ListTable columns={["Name", "Model", ""]}>
									{aiConfigs?.map((config) => (
										<tr key={config.aiId} className={LIST_ROW}>
											<td className={`${LIST_TD} font-medium text-foreground`}>
												{config.name}
											</td>
											<td
												className={`${LIST_TD} break-all text-muted-foreground`}
											>
												{config.model}
											</td>
											<td className={`${LIST_TD} whitespace-nowrap`}>
												<div className="flex items-center justify-end gap-1">
													{permissions?.ai.update && (
														<HandleAi aiId={config.aiId} />
													)}
													{permissions?.ai.delete && (
														<DialogAction
															title="Delete AI"
															description="Are you sure you want to delete this AI?"
															type="destructive"
															onClick={async () => {
																await mutateAsync({
																	aiId: config.aiId,
																})
																	.then(() => {
																		toast.success("AI deleted successfully");
																		refetch();
																	})
																	.catch(() => {
																		toast.error("Error deleting AI");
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
					</CardContent>
				</div>
			</Card>
		</div>
	);
};
