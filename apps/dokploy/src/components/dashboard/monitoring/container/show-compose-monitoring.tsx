import { Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { badgeStateColor } from "~/components/dashboard/application/logs/show";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";
import { ContainerMonitoring } from "./show-container-monitoring";

// Docker names never start with an underscore, so it can't be a container.
const ALL = "_all";

interface Props {
	appName: string;
	serviceId: string;
	serverId?: string;
	appType: "stack" | "docker-compose";
}

export const ComposeMonitoring = ({
	appName,
	serviceId,
	appType = "stack",
	serverId,
}: Props) => {
	const { data, isPending } = api.docker.getContainersByAppNameMatch.useQuery(
		{
			appName: appName,
			appType,
			serverId,
		},
		{
			enabled: !!appName,
		},
	);

	const [selected, setSelected] = useState(ALL);
	const container =
		data?.length === 1
			? data[0]
			: data?.find((container) => container.name === selected);

	const { mutateAsync: restart, isPending: isRestarting } =
		api.docker.restartContainer.useMutation();

	return (
		<ContainerMonitoring
			appName={container?.name}
			serviceId={serviceId}
			serverId={serverId || undefined}
			toolbar={
				<>
					<Select
						onValueChange={setSelected}
						value={container?.name ?? (data?.length ? ALL : "")}
					>
						<SelectTrigger className="h-9 w-[260px]">
							{isPending ? (
								<span className="flex items-center gap-2 text-muted-foreground">
									<Loader2 className="size-3.5 animate-spin" />
									Loading containers
								</span>
							) : (
								<SelectValue placeholder="Select a container" />
							)}
						</SelectTrigger>
						<SelectContent>
							{(data?.length ?? 0) > 1 && (
								<SelectItem value={ALL}>All containers</SelectItem>
							)}
							<SelectGroup>
								<SelectLabel>Containers ({data?.length})</SelectLabel>
								{data?.map((container) => (
									<SelectItem
										key={container.containerId}
										value={container.name}
									>
										{container.name}
										<Badge variant={badgeStateColor(container.state)}>
											{container.state}
										</Badge>
									</SelectItem>
								))}
							</SelectGroup>
						</SelectContent>
					</Select>
					{container && (
						<Button
							variant="outline"
							className="h-9"
							isLoading={isRestarting}
							onClick={async () => {
								await restart({ containerId: container.containerId }).then(
									() => {
										toast.success("Container restarted");
									},
								);
							}}
						>
							<RefreshCw />
							Restart
						</Button>
					)}
				</>
			}
		/>
	);
};
