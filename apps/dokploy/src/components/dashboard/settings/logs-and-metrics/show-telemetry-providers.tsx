import { ScrollText, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { telemetryProviderIcons } from "~/components/icons/telemetry-provider-icons";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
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

	const signals = provider.signals
		.filter((signal) => signal === "logs" || signal === "metrics")
		.map((signal) => (signal === "logs" ? "Logs" : "Metrics"))
		.join(" + ");

	return (
		<Row
			title={
				<>
					{ProviderIcon && <ProviderIcon className="size-4 shrink-0" />}
					<span className="truncate">{provider.name}</span>
				</>
			}
			meta={[typeLabel, signals].filter(Boolean).join(" · ")}
			dimmed={!provider.enabled}
			status={
				!provider.enabled && <StatusPill tone="muted">Disabled</StatusPill>
			}
			actions={
				<>
					{canEdit && (
						<HandleTelemetryProvider
							telemetryProviderId={provider.telemetryProviderId}
						/>
					)}
					{canDelete && (
						<DialogAction
							title="Delete provider"
							description={`Delete ${provider.name}? Agents shipping to it are re-applied without it, and removed if nothing is left.`}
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
											toast.success("Provider deleted");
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
};

export const ShowTelemetryProviders = () => {
	const utils = api.useUtils();
	const { data, isPending, refetch } = api.telemetryProvider.all.useQuery();
	const { data: availableTypes } =
		api.telemetryProvider.availableTypes.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

	const canCreate = !!permissions?.telemetryProvider.create;

	return (
		<section className="flex flex-col gap-3">
			<div className="flex items-center justify-between gap-3">
				<h3 className="m-0 font-medium text-[15px]">Providers</h3>
				{canCreate && !!data?.length && <HandleTelemetryProvider />}
			</div>
			{isPending ? (
				<ListLoader rows={2} />
			) : !data?.length ? (
				<EmptyState
					icon={ScrollText}
					title="No providers yet"
					description="Connect Loki, Datadog, New Relic and more to ship logs and metrics."
					action={canCreate && <HandleTelemetryProvider />}
				/>
			) : (
				<RowList>
					{data.map((provider) => (
						<TelemetryProviderRow
							key={provider.telemetryProviderId}
							provider={provider}
							typeLabel={
								availableTypes?.find((t) => t.type === provider.providerType)
									?.label ?? provider.providerType
							}
							canEdit={canCreate}
							canDelete={!!permissions?.telemetryProvider.delete}
							onDeleted={() => {
								refetch();
								utils.telemetryProvider.serverStatus.invalidate();
							}}
						/>
					))}
				</RowList>
			)}
		</section>
	);
};
