import { useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { api, type RouterOutputs } from "~/utils/api";

export type SharedEnvUsage =
	RouterOutputs["sharedEnv"]["byEnvironment"][number]["usedBy"][number];

interface Props {
	services: SharedEnvUsage[];
	onDone: () => void;
}

export const RedeployPicker = ({ services, onDone }: Props) => {
	const [picked, setPicked] = useState(
		() => new Set(services.map((service) => service.serviceId)),
	);
	const [isPending, setIsPending] = useState(false);
	const application = api.application.redeploy.useMutation();
	const compose = api.compose.redeploy.useMutation();
	const count = picked.size;

	const toggle = (serviceId: string, checked: boolean) => {
		setPicked((current) => {
			const next = new Set(current);
			if (checked) next.add(serviceId);
			else next.delete(serviceId);
			return next;
		});
	};

	const redeploy = async () => {
		setIsPending(true);
		const title = "Shared env update";
		const results = await Promise.allSettled(
			services
				.filter((service) => picked.has(service.serviceId))
				.map((service) =>
					service.serviceType === "application"
						? application.mutateAsync({
								applicationId: service.serviceId,
								title,
							})
						: compose.mutateAsync({ composeId: service.serviceId, title }),
				),
		);
		setIsPending(false);
		const failed = results.filter(
			(result) => result.status === "rejected",
		).length;
		if (failed > 0) {
			toast.error(`${failed} of ${results.length} redeploys failed`);
		} else {
			toast.success("Redeploy started");
		}
		onDone();
	};

	return (
		<div className="flex flex-col gap-4">
			<h3 className="text-base font-semibold">Redeploy now?</h3>
			<div className="divide-y rounded-lg border">
				{services.map((service) => (
					<div
						key={service.serviceId}
						className="flex h-12 items-center gap-3 px-4"
					>
						<Checkbox
							id={`redeploy-${service.serviceId}`}
							checked={picked.has(service.serviceId)}
							onCheckedChange={(checked) =>
								toggle(service.serviceId, checked === true)
							}
						/>
						<label
							htmlFor={`redeploy-${service.serviceId}`}
							className="flex flex-1 cursor-pointer items-center gap-3 text-sm"
						>
							<span className="flex-1 truncate">{service.name}</span>
							<span className="font-mono text-xs text-muted-foreground">
								{service.serviceType}
							</span>
						</label>
					</div>
				))}
			</div>
			<div className="flex justify-end gap-2">
				<Button type="button" variant="outline" onClick={onDone}>
					Later
				</Button>
				<Button
					type="button"
					isLoading={isPending}
					disabled={count === 0}
					onClick={redeploy}
				>
					{count === 1 ? "Redeploy 1 service" : `Redeploy ${count} services`}
				</Button>
			</div>
		</div>
	);
};
