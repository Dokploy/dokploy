import {
	CheckCircle2,
	Loader2,
	Power,
	PowerOff,
	Scale,
	XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";

interface Props {
	applicationId: string;
}

const Loading = ({ label }: { label: string }) => (
	<div className="flex items-center gap-2 text-sm text-muted-foreground">
		<Loader2 className="size-4 animate-spin" />
		{label}
	</div>
);

export const ShowHighAvailability = ({ applicationId }: Props) => {
	const utils = api.useUtils();
	const [workersOnlyDraft, setWorkersOnlyDraft] = useState<boolean>();
	const { data, refetch } = api.application.highAvailabilityStatus.useQuery(
		{ applicationId, workersOnly: workersOnlyDraft },
		{ enabled: !!applicationId, placeholderData: (previous) => previous },
	);
	// The settings forms on this page only refresh application.one, so follow
	// it to re-run the checks after a health check, port or mount changes.
	const { dataUpdatedAt } = api.application.one.useQuery({ applicationId });
	const lastUpdatedAt = useRef(dataUpdatedAt);
	useEffect(() => {
		if (dataUpdatedAt === lastUpdatedAt.current) return;
		lastUpdatedAt.current = dataUpdatedAt;
		refetch();
	}, [dataUpdatedAt, refetch]);
	const replicas = api.application.highAvailabilityReplicas.useQuery(
		{ applicationId },
		{ enabled: !!data?.enabled, refetchInterval: 10_000 },
	);
	const { mutateAsync, isPending } =
		api.application.setHighAvailability.useMutation();
	const rebalance = api.application.rebalanceHighAvailability.useMutation();

	const workersOnly = workersOnlyDraft ?? data?.workersOnly ?? false;

	const save = async (enabled: boolean, nextWorkersOnly: boolean) => {
		await mutateAsync({ applicationId, enabled, workersOnly: nextWorkersOnly })
			.then(async () => {
				toast.success(
					enabled
						? "High availability saved. Redeploy to apply it."
						: "High availability disabled. Redeploy to apply it.",
				);
				setWorkersOnlyDraft(undefined);
				await Promise.all([
					refetch(),
					utils.application.one.invalidate({ applicationId }),
				]);
			})
			.catch((error) => {
				toast.error(error.message);
			});
	};

	const onRebalance = async () => {
		await rebalance
			.mutateAsync({ applicationId })
			.then(async () => {
				toast.success("Rebalancing replicas, one at a time.");
				await replicas.refetch();
			})
			.catch((error) => {
				toast.error(error.message);
			});
	};

	const onWorkersOnlyChange = async (checked: boolean) => {
		if (data?.enabled) {
			await save(true, checked);
			return;
		}
		setWorkersOnlyDraft(checked);
	};

	const health = replicas.data?.health;

	const failing = data?.checks.filter((check) => !check.ok) ?? [];

	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between gap-4">
				<div className="flex items-center gap-2">
					<CardTitle>High availability</CardTitle>
					{data && (
						<span
							className={
								data.enabled
									? "text-xs text-green-600 dark:text-green-500"
									: "text-xs text-muted-foreground"
							}
						>
							{data.enabled ? "On" : "Off"}
						</span>
					)}
				</div>
				{data &&
					(data.enabled ? (
						<Button
							size="xs"
							variant="outline"
							isLoading={isPending}
							onClick={() => save(false, false)}
						>
							<PowerOff />
							Disable
						</Button>
					) : (
						<Button
							size="xs"
							isLoading={isPending}
							disabled={!data.canEnable}
							onClick={() => save(true, workersOnly)}
						>
							<Power />
							Enable
						</Button>
					))}
			</CardHeader>
			<CardContent className="flex flex-col gap-3">
				<p className="text-sm text-muted-foreground">
					2+ replicas across nodes with rolling updates. Stateless apps only.
				</p>
				<div className="flex items-center justify-between gap-3 rounded-lg border border-border px-4 py-3">
					<div className="flex min-w-0 flex-col gap-0.5">
						<Label htmlFor="ha-workers-only">Workers only</Label>
						<span className="text-xs text-muted-foreground">
							Keep replicas off the manager. Needs 2+ workers.
						</span>
					</div>
					<Switch
						id="ha-workers-only"
						checked={workersOnly}
						disabled={!data || isPending}
						onCheckedChange={onWorkersOnlyChange}
					/>
				</div>
				{!data ? (
					<Loading label="Checking requirements..." />
				) : failing.length > 0 ? (
					<div className="flex flex-col gap-1.5 rounded-lg border border-border px-4 py-3">
						<span className="text-xs text-muted-foreground">
							{data.checks.length - failing.length} of {data.checks.length}{" "}
							requirements met
						</span>
						<ul className="flex flex-col gap-1.5">
							{failing.map((check) => (
								<li key={check.id} className="flex items-start gap-2 text-sm">
									<XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
									<span>{check.message}</span>
								</li>
							))}
						</ul>
					</div>
				) : (
					<span className="flex items-center gap-2 text-sm text-muted-foreground">
						<CheckCircle2 className="size-3.5 text-green-600 dark:text-green-500" />
						All requirements met
					</span>
				)}
				{data?.enabled && (
					<div className="flex flex-col gap-3 rounded-lg border border-border px-4 py-3">
						{health && replicas.data ? (
							<>
								<div className="flex items-center justify-between gap-2">
									<span className="text-sm font-medium">
										{health.running}/{data.replicas} replicas running
									</span>
									{health.degraded ? (
										<Badge variant="destructive">Degraded</Badge>
									) : (
										<Badge>Healthy</Badge>
									)}
								</div>
								<ul className="flex flex-col gap-1 text-sm text-muted-foreground">
									{replicas.data.tasks.map((task, index) => (
										<li
											key={`${task.node}-${index}`}
											className="flex justify-between"
										>
											<span>{task.node}</span>
											<span>{task.state}</span>
										</li>
									))}
								</ul>
								{health.degraded && (
									<AlertBlock type="warning">
										<div className="flex flex-col gap-2">
											<span>{health.degraded}</span>
											{health.canRebalance && (
												<Button
													size="sm"
													variant="secondary"
													className="w-fit"
													isLoading={rebalance.isPending}
													onClick={onRebalance}
												>
													<Scale />
													Rebalance
												</Button>
											)}
										</div>
									</AlertBlock>
								)}
							</>
						) : (
							<Loading label="Loading replicas..." />
						)}
						<span className="text-xs text-muted-foreground">
							Traefik runs on the manager, so traffic stops if it goes down.
						</span>
					</div>
				)}
			</CardContent>
		</Card>
	);
};
