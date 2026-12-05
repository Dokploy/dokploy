import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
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

	return (
		<Card className="bg-background">
			<CardHeader className="flex flex-row justify-between gap-4 flex-wrap">
				<div className="min-w-52 flex-1">
					<CardTitle className="text-xl flex items-center gap-2">
						High Availability
						{data &&
							(data.enabled ? (
								<Badge>Enabled</Badge>
							) : (
								<Badge variant="secondary">Disabled</Badge>
							))}
					</CardTitle>
					<CardDescription>
						Run at least 2 replicas spread across swarm nodes, with rolling
						updates and automatic rollback. For stateless applications only.
					</CardDescription>
				</div>
				{data &&
					(data.enabled ? (
						<Button
							variant="secondary"
							isLoading={isPending}
							onClick={() => save(false, false)}
						>
							Disable
						</Button>
					) : (
						<Button
							isLoading={isPending}
							disabled={!data.canEnable}
							onClick={() => save(true, workersOnly)}
						>
							Enable
						</Button>
					))}
			</CardHeader>
			<CardContent className="flex flex-col gap-4">
				<div className="flex items-start justify-between gap-4 rounded-lg border p-3">
					<div className="flex flex-col gap-1">
						<Label htmlFor="ha-workers-only">
							Run replicas only on worker nodes
						</Label>
						<span className="text-sm text-muted-foreground">
							All traffic enters through Traefik on the manager. Keeping
							replicas off the manager leaves its CPU and network for routing.
							Needs at least 2 workers.
						</span>
					</div>
					<Switch
						id="ha-workers-only"
						checked={workersOnly}
						disabled={!data || isPending}
						onCheckedChange={onWorkersOnlyChange}
					/>
				</div>
				{data ? (
					<ul className="flex flex-col gap-2">
						{data.checks.map((check) => (
							<li key={check.id} className="flex items-start gap-2 text-sm">
								{check.ok ? (
									<CheckCircle2 className="size-4 mt-0.5 shrink-0 text-green-500" />
								) : (
									<XCircle className="size-4 mt-0.5 shrink-0 text-red-500" />
								)}
								<span className={check.ok ? "text-muted-foreground" : ""}>
									{check.message}
								</span>
							</li>
						))}
					</ul>
				) : (
					<Loading label="Checking requirements..." />
				)}
				{data?.enabled && (
					<div className="flex flex-col gap-3 rounded-lg border p-3">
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
							Protects against an application or worker node going down. Traefik
							runs on the manager node, so if the manager goes down, traffic
							stops.
						</span>
					</div>
				)}
			</CardContent>
		</Card>
	);
};
