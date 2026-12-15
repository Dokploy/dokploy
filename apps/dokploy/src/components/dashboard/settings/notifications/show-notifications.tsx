import { Bell, Mail, PenBoxIcon, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import {
	DiscordIcon,
	GotifyIcon,
	LarkIcon,
	MattermostIcon,
	NtfyIcon,
	ResendIcon,
	SlackIcon,
	TeamsIcon,
	TelegramIcon,
} from "~/components/icons/notification-icons";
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
import { HandleNotifications } from "./handle-notifications";

const notificationIcons: Record<string, ReactNode> = {
	slack: <SlackIcon className="size-5" />,
	telegram: <TelegramIcon className="size-5" />,
	discord: <DiscordIcon className="size-5" />,
	email: <Mail className="size-5 text-muted-foreground" />,
	resend: <ResendIcon className="size-5 text-muted-foreground" />,
	gotify: <GotifyIcon className="size-5" />,
	ntfy: <NtfyIcon className="size-5" />,
	custom: <PenBoxIcon className="size-5 text-muted-foreground" />,
	lark: <LarkIcon className="size-5 text-muted-foreground" />,
	teams: <TeamsIcon className="size-5 text-muted-foreground" />,
	mattermost: <MattermostIcon className="size-5" />,
};

export const ShowNotifications = () => {
	const { data, isPending, refetch } = api.notification.all.useQuery();
	const { mutateAsync, isPending: isRemoving } =
		api.notification.remove.useMutation();
	const { data: permissions } = api.user.getPermissions.useQuery();

	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar  p-1.5 sm:p-2.5 rounded-xl  max-w-5xl mx-auto">
				<div className="rounded-xl bg-background shadow-md ">
					<CardHeader className="">
						<CardTitle className="text-xl flex flex-row gap-2">
							<Bell className="size-6 text-muted-foreground self-center" />
							Notifications
						</CardTitle>
						<CardDescription>
							Add your providers to receive notifications, like Discord, Slack,
							Telegram, Teams, Email, Resend, Lark.
						</CardDescription>
					</CardHeader>
					<CardContent className="px-3 sm:px-6 space-y-2 py-8 border-t">
						{isPending ? (
							<ListLoader />
						) : (
							<>
								{data?.length === 0 ? (
									<EmptyState
										icon={Bell}
										title="No notification providers yet"
										description="Connect Slack, Discord, email and more to get alerts about deployments and backups."
										action={
											permissions?.notification.create && (
												<HandleNotifications />
											)
										}
									/>
								) : (
									<div className="flex flex-col gap-4">
										<ListToolbar count={data?.length ?? 0} noun="provider">
											{permissions?.notification.create && (
												<HandleNotifications />
											)}
										</ListToolbar>
										<ListTable columns={["Name", "Type", ""]}>
											{data?.map((notification) => (
												<tr
													key={notification.notificationId}
													className={LIST_ROW}
												>
													<td className={LIST_TD}>
														<span className="flex items-center gap-3 font-medium text-foreground">
															<span className="flex size-5 shrink-0 items-center justify-center">
																{
																	notificationIcons[
																		notification.notificationType
																	]
																}
															</span>
															{notification.name}
														</span>
													</td>
													<td
														className={`${LIST_TD} capitalize text-muted-foreground`}
													>
														{notification.notificationType}
													</td>
													<td className={`${LIST_TD} whitespace-nowrap`}>
														<div className="flex items-center justify-end gap-1">
															<HandleNotifications
																notificationId={notification.notificationId}
															/>
															{permissions?.notification.delete && (
																<DialogAction
																	title="Delete Notification"
																	description="Are you sure you want to delete this notification?"
																	type="destructive"
																	onClick={async () => {
																		await mutateAsync({
																			notificationId:
																				notification.notificationId,
																		})
																			.then(() => {
																				toast.success(
																					"Notification deleted successfully",
																				);
																				refetch();
																			})
																			.catch(() => {
																				toast.error(
																					"Error deleting notification",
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
