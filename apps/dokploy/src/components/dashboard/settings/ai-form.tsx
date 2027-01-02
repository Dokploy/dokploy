import { BotIcon, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	ListToolbar,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
import { Button } from "~/components/ui/button";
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

	const actions = (
		<>
			{isOrgAdmin && <HandleAiProviders />}
			{permissions?.ai.create && <HandleAi />}
		</>
	);

	if (isPending) return <ListLoader />;

	if (!aiConfigs?.length) {
		return (
			<StackedCard title="Providers" className="p-0">
				<EmptyState
					icon={BotIcon}
					title="No AI providers yet"
					description="Connect a model provider to use the AI assistant."
					action={actions}
				/>
			</StackedCard>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			<ListToolbar count={aiConfigs.length} noun="provider">
				{actions}
			</ListToolbar>
			<RowList>
				{aiConfigs.map((config) => (
					<Row
						key={config.aiId}
						title={<span className="truncate">{config.name}</span>}
						meta={`${config.model} · ${config.apiUrl}`}
						dimmed={!config.isEnabled}
						status={
							!config.isEnabled && (
								<StatusPill tone="muted">Disabled</StatusPill>
							)
						}
						actions={
							<>
								{permissions?.ai.update && <HandleAi aiId={config.aiId} />}
								{permissions?.ai.delete && (
									<DialogAction
										title="Delete AI provider"
										description={`Delete ${config.name}?`}
										type="destructive"
										onClick={async () => {
											await mutateAsync({ aiId: config.aiId })
												.then(() => {
													toast.success("AI provider deleted");
													refetch();
												})
												.catch(() => {
													toast.error("Error deleting AI provider");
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
