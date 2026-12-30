import { Bell, Trash2 } from "lucide-react";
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
import {
	HandleNotifications,
	NOTIFICATION_EVENTS,
	notificationsMap,
} from "./handle-notifications";

export const ShowNotifications = () => {
	const { data, isPending, refetch } = api.notification.all.useQuery();
	const { mutateAsync, isPending: isRemoving } =
		api.notification.remove.useMutation();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();

	if (isPending) return <ListLoader />;

	const addButton = permissions?.notification.create && <HandleNotifications />;

	if (!data?.length) {
		return (
			<StackedCard title="Notifications" className="p-0">
				<EmptyState
					icon={Bell}
					title="No notifications yet"
					description="Get deploy, backup and server alerts in Slack, Discord, email and more."
					action={addButton}
				/>
			</StackedCard>
		);
	}

	const events = NOTIFICATION_EVENTS.filter(
		(event) => event.scope === "all" || (event.scope === "cloud") === !!isCloud,
	);

	return (
		<div className="flex flex-col gap-3">
			<ListToolbar count={data.length} noun="notification">
				{addButton}
			</ListToolbar>
			<RowList>
				{data.map((notification) => {
					const provider = notificationsMap[notification.notificationType];
					const Icon = provider?.icon ?? Bell;
					const enabled = events.filter((event) => notification[event.name]);
					return (
						<Row
							key={notification.notificationId}
							title={
								<>
									<Icon className="size-4 shrink-0" />
									<span className="truncate">{notification.name}</span>
								</>
							}
							meta={`${provider?.label ?? notification.notificationType} · ${
								enabled.length
									? enabled.map((event) => event.label).join(", ")
									: "No events"
							}${
								notification.projectIds
									? ` · ${notification.projectIds.length} ${
											notification.projectIds.length === 1
												? "project"
												: "projects"
										}`
									: ""
							}`}
							actions={
								<>
									<HandleNotifications
										notificationId={notification.notificationId}
									/>
									{permissions?.notification.delete && (
										<DialogAction
											title="Delete notification"
											description={`Delete ${notification.name}? Alerts stop being sent to it.`}
											type="destructive"
											onClick={async () => {
												await mutateAsync({
													notificationId: notification.notificationId,
												})
													.then(() => {
														toast.success("Notification deleted");
														refetch();
													})
													.catch(() => {
														toast.error("Error deleting notification");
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
					);
				})}
			</RowList>
		</div>
	);
};
