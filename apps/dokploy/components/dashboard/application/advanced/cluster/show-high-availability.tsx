import { CheckCircle2, XCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AlertBlock } from "@/components/shared/alert-block";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api } from "@/utils/api";

interface Props {
	applicationId: string;
}

export const ShowHighAvailability = ({ applicationId }: Props) => {
	const utils = api.useUtils();
	const [workersOnlyDraft, setWorkersOnlyDraft] = useState<boolean>();
	const { data, refetch } = api.application.highAvailabilityStatus.useQuery(
		{ applicationId, workersOnly: workersOnlyDraft },
		{ enabled: !!applicationId, placeholderData: (previous) => previous },
	);
	const { mutateAsync, isPending } =
		api.application.setHighAvailability.useMutation();

	if (!data) return null;

	const workersOnly = workersOnlyDraft ?? data.workersOnly;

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

	const onWorkersOnlyChange = async (checked: boolean) => {
		if (data.enabled) {
			await save(true, checked);
			return;
		}
		setWorkersOnlyDraft(checked);
	};

	return (
		<Card className="bg-background">
			<CardHeader className="flex flex-row justify-between gap-4">
				<div>
					<CardTitle className="text-xl flex items-center gap-2">
						High Availability
						{data.enabled ? (
							<Badge>Enabled</Badge>
						) : (
							<Badge variant="secondary">Disabled</Badge>
						)}
					</CardTitle>
					<CardDescription>
						Run at least 2 replicas spread across swarm nodes, with rolling
						updates and automatic rollback. For stateless applications only.
					</CardDescription>
				</div>
				{data.enabled ? (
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
				)}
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
						disabled={isPending}
						onCheckedChange={onWorkersOnlyChange}
					/>
				</div>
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
				{data.enabled && (
					<AlertBlock type="info">
						{data.replicas} replicas spread across{" "}
						{workersOnly ? "worker nodes" : "the swarm nodes"}. This protects
						against an application or worker node going down. Traefik runs on
						the manager node, so if the manager goes down, traffic stops.
					</AlertBlock>
				)}
			</CardContent>
		</Card>
	);
};
