import { Copy, Rocket, Server, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { telemetryProviderIcons } from "~/components/icons/telemetry-provider-icons";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Label } from "~/components/ui/label";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

type Status = "running" | "not-running" | "stopped" | "unknown";

const STATUS: Record<
	Status,
	{ label: string; tone: "success" | "warning" | "error" | "muted" }
> = {
	running: { label: "Running", tone: "success" },
	"not-running": { label: "Not running", tone: "warning" },
	stopped: { label: "Not deployed", tone: "muted" },
	unknown: { label: "Unreachable", tone: "error" },
};

export const ShowServers = () => {
	const utils = api.useUtils();
	const [selection, setSelection] = useState<Record<string, string[]>>({});
	const [pendingTarget, setPendingTarget] = useState<string | null>(null);
	const [errors, setErrors] = useState<
		Record<string, { title: string; message: string }>
	>({});

	const { data: providers } = api.telemetryProvider.all.useQuery();
	const { data: targets, isPending } =
		api.telemetryProvider.serverStatus.useQuery(undefined, {
			refetchOnWindowFocus: false,
			staleTime: 30_000,
			trpc: { context: { skipBatch: true } },
		});

	const { mutateAsync: deployOnServer } =
		api.telemetryProvider.deployOnServer.useMutation();
	const { mutateAsync: removeOnServer } =
		api.telemetryProvider.removeOnServer.useMutation();

	const keyOf = (serverId: string | null) => serverId ?? "local";

	// The selection can still hold providers deleted since it was made.
	const idsFor = (serverId: string | null, saved: string[]) => {
		const ids = selection[keyOf(serverId)] ?? saved;
		return providers
			? ids.filter((id) => providers.some((p) => p.telemetryProviderId === id))
			: ids;
	};

	const toggleProvider = (
		serverId: string | null,
		saved: string[],
		telemetryProviderId: string,
	) => {
		const key = keyOf(serverId);
		const current = idsFor(serverId, saved);
		setSelection({
			...selection,
			[key]: current.includes(telemetryProviderId)
				? current.filter((id) => id !== telemetryProviderId)
				: [...current, telemetryProviderId],
		});
	};

	const setError = (
		serverId: string | null,
		error?: { title: string; message: string },
	) =>
		setErrors((prev) => {
			const next = { ...prev };
			if (error) {
				next[keyOf(serverId)] = error;
			} else {
				delete next[keyOf(serverId)];
			}
			return next;
		});

	// The task is still starting right after a deploy, so look again once it had time to come up.
	const refreshStatus = () => {
		utils.telemetryProvider.serverStatus.invalidate();
		setTimeout(() => utils.telemetryProvider.serverStatus.invalidate(), 8_000);
	};

	const handleDeploy = async (serverId: string | null, ids: string[]) => {
		setPendingTarget(keyOf(serverId));
		setError(serverId);
		await deployOnServer({ serverId, providerIds: ids })
			.then(() => {
				toast.success("Vector agent deployed");
				refreshStatus();
			})
			.catch((error) => {
				setError(serverId, {
					title: "Deploy failed",
					message:
						error instanceof Error
							? error.message
							: "Failed to deploy the agent",
				});
				refreshStatus();
			})
			.finally(() => setPendingTarget(null));
	};

	const handleRemove = async (serverId: string | null) => {
		setPendingTarget(keyOf(serverId));
		setError(serverId);
		await removeOnServer({ serverId })
			.then(() => {
				toast.success("Vector agent removed");
				setSelection((prev) => ({ ...prev, [keyOf(serverId)]: [] }));
				refreshStatus();
			})
			.catch((error) => {
				setError(serverId, {
					title: "Remove failed",
					message:
						error instanceof Error
							? error.message
							: "Failed to remove the agent",
				});
				refreshStatus();
			})
			.finally(() => setPendingTarget(null));
	};

	const hasProviders = (providers?.length ?? 0) > 0;
	const visibleTargets = hasProviders
		? targets
		: targets?.filter(
				(target) =>
					target.telemetryProviderIds.length > 0 ||
					target.status === "running" ||
					target.status === "not-running",
			);

	return (
		<section className="flex flex-col gap-3">
			<div className="flex flex-col gap-0.5">
				<h3 className="m-0 font-medium text-[15px]">Servers</h3>
				<p className="m-0 text-xs text-muted-foreground">
					Pick the providers each server ships to and deploy its agent. Services
					deployed earlier need a redeploy to ship their logs.
				</p>
			</div>
			{isPending ? (
				<ListLoader rows={2} />
			) : !visibleTargets?.length ? (
				<EmptyState
					icon={Server}
					title={hasProviders ? "No servers yet" : "No providers to ship to"}
					description={
						hasProviders
							? "Add a remote server to ship its logs and metrics."
							: "Add a provider above, then pick the servers that send to it."
					}
				/>
			) : (
				<RowList>
					{visibleTargets.map((target) => {
						const key = keyOf(target.serverId);
						const saved = target.telemetryProviderIds;
						const ids = idsFor(target.serverId, saved);
						const isBusy = pendingTarget === key;
						const agentDeployed = target.status !== "stopped";
						const hasEnabledSelected = ids.some(
							(id) =>
								providers?.find((p) => p.telemetryProviderId === id)?.enabled,
						);
						const status = STATUS[target.status as Status] ?? STATUS.unknown;
						const error = errors[key];

						return (
							<div
								key={key}
								className="flex flex-col gap-3 border-b border-border px-4 py-3 last:border-b-0"
							>
								<div className="flex items-center gap-3">
									<div className="flex min-w-0 flex-1 flex-col gap-0.5">
										<span className="truncate text-sm font-medium">
											{target.name}
										</span>
										{target.ipAddress && (
											<span className="truncate text-xs text-muted-foreground">
												{target.ipAddress}
											</span>
										)}
									</div>
									<StatusPill tone={status.tone}>{status.label}</StatusPill>
									<div className="flex shrink-0 items-center gap-1">
										{agentDeployed && (
											<DialogAction
												title="Remove the Vector agent"
												description="This server stops shipping logs and metrics until you deploy it again."
												type="destructive"
												onClick={() => handleRemove(target.serverId)}
											>
												<Button
													variant="ghost"
													size="xs"
													className="text-muted-foreground"
													disabled={isBusy}
												>
													<Trash2 />
													Remove
												</Button>
											</DialogAction>
										)}
										{hasProviders && (
											<Button
												variant="outline"
												size="xs"
												isLoading={isBusy}
												disabled={!hasEnabledSelected}
												onClick={() => handleDeploy(target.serverId, ids)}
											>
												<Rocket />
												{agentDeployed || saved.length > 0
													? "Redeploy"
													: "Deploy"}
											</Button>
										)}
									</div>
								</div>

								{hasProviders && (
									<div className="flex flex-wrap gap-x-5 gap-y-2">
										{providers?.map((provider) => {
											const ProviderIcon =
												telemetryProviderIcons[
													provider.providerType as keyof typeof telemetryProviderIcons
												];
											const checked = ids.includes(
												provider.telemetryProviderId,
											);
											return (
												<Label
													key={provider.telemetryProviderId}
													className={cn(
														"font-normal",
														provider.enabled
															? "cursor-pointer"
															: "cursor-not-allowed opacity-50",
													)}
												>
													<Checkbox
														disabled={!provider.enabled && !checked}
														checked={checked}
														onCheckedChange={() =>
															toggleProvider(
																target.serverId,
																saved,
																provider.telemetryProviderId,
															)
														}
													/>
													{ProviderIcon && (
														<ProviderIcon className="size-3.5 shrink-0" />
													)}
													{provider.name}
													<span className="text-xs text-muted-foreground">
														{provider.enabled
															? provider.signals.join(" + ")
															: "disabled"}
													</span>
												</Label>
											);
										})}
									</div>
								)}

								{ids.length > 0 && !hasEnabledSelected && (
									<p className="m-0 text-xs text-yellow-600 dark:text-yellow-500">
										Every selected provider is disabled, nothing would ship.
									</p>
								)}

								{error && (
									<div className="flex flex-col gap-2 app-error">
										<div className="flex items-center justify-between gap-2">
											<span className="font-medium">{error.title}</span>
											<Button
												variant="ghost"
												size="icon-sm"
												aria-label="Copy error"
												onClick={() => {
													navigator.clipboard.writeText(error.message);
													toast.success("Error copied");
												}}
											>
												<Copy className="size-3.5" />
											</Button>
										</div>
										<pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-xs">
											{error.message}
										</pre>
									</div>
								)}
							</div>
						);
					})}
				</RowList>
			)}
		</section>
	);
};
