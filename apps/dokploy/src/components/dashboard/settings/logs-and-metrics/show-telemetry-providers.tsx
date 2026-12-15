import { ScrollText, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { telemetryProviderIcons } from "~/components/icons/telemetry-provider-icons";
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
import { HandleTelemetryProvider } from "./handle-telemetry-provider";

interface TelemetryProviderRowProps {
	provider: {
		telemetryProviderId: string;
		name: string;
		enabled: boolean;
		providerType: string;
		signals: string[];
	};
	typeLabel: string;
	canEdit: boolean;
	canDelete: boolean;
	onDeleted: () => void;
}

const TelemetryProviderRow = ({
	provider,
	typeLabel,
	canEdit,
	canDelete,
	onDeleted,
}: TelemetryProviderRowProps) => {
	const { mutateAsync, isPending: isRemoving } =
		api.telemetryProvider.remove.useMutation();
	const ProviderIcon =
		telemetryProviderIcons[
			provider.providerType as keyof typeof telemetryProviderIcons
		];

	return (
		<tr className={LIST_ROW}>
			<td className={LIST_TD}>
				<span className="flex items-center gap-3 font-medium text-foreground">
					{ProviderIcon && <ProviderIcon className="size-5 shrink-0" />}
					{provider.name}
				</span>
			</td>
			<td className={`${LIST_TD} text-muted-foreground`}>{typeLabel}</td>
			<td className={`${LIST_TD} text-muted-foreground`}>
				{provider.signals
					.filter((signal) => signal === "logs" || signal === "metrics")
					.map((signal) => (signal === "logs" ? "Logs" : "Metrics"))
					.join(" · ") || "—"}
			</td>
			<td className={`${LIST_TD} text-muted-foreground`}>
				<span className="flex items-center gap-1.5">
					<span
						className={`size-1.5 rounded-full ${provider.enabled ? "bg-green-500" : "bg-muted-foreground/50"}`}
					/>
					{provider.enabled ? "Enabled" : "Disabled"}
				</span>
			</td>
			<td className={`${LIST_TD} whitespace-nowrap`}>
				<div className="flex items-center justify-end gap-1">
					{canEdit && (
						<HandleTelemetryProvider
							telemetryProviderId={provider.telemetryProviderId}
						/>
					)}

					{canDelete && (
						<DialogAction
							title="Delete provider"
							description="Are you sure you want to delete this provider? Every agent shipping to it is re-applied without it, and removed if nothing is left."
							type="destructive"
							onClick={async () => {
								await mutateAsync({
									telemetryProviderId: provider.telemetryProviderId,
								})
									.then((result) => {
										if (result.warning) {
											toast.warning("Provider deleted", {
												description: result.warning,
											});
										} else {
											toast.success(
												"Provider deleted — the agents that used it were re-applied",
											);
										}
										onDeleted();
									})
									.catch(() => {
										toast.error("Error deleting provider");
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
	);
};

export const ShowTelemetryProviders = () => {
	const utils = api.useUtils();
	const { data, isPending, refetch } = api.telemetryProvider.all.useQuery();
	const { data: availableTypes } =
		api.telemetryProvider.availableTypes.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar  p-1.5 sm:p-2.5 rounded-xl  max-w-5xl mx-auto">
				<div className="rounded-xl bg-background shadow-md ">
					<CardHeader className="">
						<CardTitle className="text-xl flex flex-row gap-2">
							<ScrollText className="size-6 text-muted-foreground self-center" />
							Providers
						</CardTitle>
						<CardDescription>
							Send container logs and metrics to an external provider.
						</CardDescription>
					</CardHeader>
					<CardContent className="px-3 sm:px-6 space-y-2 py-8 border-t">
						{isPending ? (
							<ListLoader />
						) : (
							<>
								{data?.length === 0 ? (
									<EmptyState
										icon={ScrollText}
										title="No providers yet"
										description="Connect Loki, Datadog, New Relic and more to ship logs and metrics."
										action={
											permissions?.telemetryProvider.create && (
												<HandleTelemetryProvider />
											)
										}
									/>
								) : (
									<div className="flex flex-col gap-4">
										<ListToolbar count={data?.length ?? 0} noun="provider">
											{permissions?.telemetryProvider.create && (
												<HandleTelemetryProvider />
											)}
										</ListToolbar>
										<ListTable
											columns={["Name", "Type", "Signals", "Status", ""]}
										>
											{data?.map((provider) => (
												<TelemetryProviderRow
													key={provider.telemetryProviderId}
													provider={provider}
													typeLabel={
														availableTypes?.find(
															(t) => t.type === provider.providerType,
														)?.label ?? provider.providerType
													}
													canEdit={!!permissions?.telemetryProvider.create}
													canDelete={!!permissions?.telemetryProvider.delete}
													onDeleted={() => {
														refetch();
														utils.telemetryProvider.serverStatus.invalidate();
													}}
												/>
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
