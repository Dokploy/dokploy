"use client";

import { BotIcon, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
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
					<CardHeader className="flex flex-col gap-2 sm:flex-row sm:justify-between">
						<div>
							<CardTitle className="text-xl flex flex-row gap-2">
								<BotIcon className="size-6 text-muted-foreground self-center" />
								AI Settings
							</CardTitle>
							<CardDescription>Manage your AI configurations</CardDescription>
						</div>
						<div className="flex flex-wrap gap-2">
							{isOrgAdmin && <HandleAiProviders />}
							{permissions?.ai.create && aiConfigs && aiConfigs?.length > 0 && (
								<HandleAi />
							)}
						</div>
					</CardHeader>
					<CardContent className="px-3 sm:px-6 space-y-2 py-8 border-t">
						{isPending ? (
							<div className="flex flex-row gap-2 items-center justify-center text-sm text-muted-foreground min-h-[25vh]">
								<span>Loading...</span>
								<Loader2 className="animate-spin size-4" />
							</div>
						) : (
							<>
								{aiConfigs?.length === 0 ? (
									<div className="flex flex-col items-center gap-3  min-h-[25vh] justify-center">
										<BotIcon className="size-8 self-center text-muted-foreground" />
										<span className="text-base text-muted-foreground text-center">
											You don't have any AI configurations
										</span>
										{permissions?.ai.create && <HandleAi />}
									</div>
								) : (
									<div className="flex flex-col gap-4 rounded-lg min-h-[25vh]">
										{aiConfigs?.map((config) => (
											<div
												key={config.aiId}
												className="flex items-center justify-between bg-sidebar p-1 w-full rounded-lg"
											>
												<div className="flex items-center justify-between p-3.5 rounded-lg bg-background border  w-full">
													<div className="min-w-0">
														<span className="text-sm font-medium break-all">
															{config.name}
														</span>
														<CardDescription className="break-all">
															{config.model}
														</CardDescription>
													</div>
													<div className="flex shrink-0 items-center">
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
																	className="group hover:bg-red-500/10 "
																	isLoading={isRemoving}
																>
																	<Trash2 className="size-4 text-primary group-hover:text-red-500" />
																</Button>
															</DialogAction>
														)}
													</div>
												</div>
											</div>
										))}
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
