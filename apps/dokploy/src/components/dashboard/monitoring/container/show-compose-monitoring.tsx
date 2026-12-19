import { Loader2, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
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

	const [containerAppName, setContainerAppName] = useState<string | undefined>(
		"",
	);

	const [containerId, setContainerId] = useState<string | undefined>();

	const { mutateAsync: restart, isPending: isRestarting } =
		api.docker.restartContainer.useMutation();

	useEffect(() => {
		if (data && data?.length > 0) {
			setContainerAppName(data[0]?.name);
			setContainerId(data[0]?.containerId);
		}
	}, [data]);

	return (
		<ContainerMonitoring
			appName={containerAppName || ""}
			serviceId={serviceId}
			serverId={serverId || undefined}
			toolbar={
				<>
					<Select
						onValueChange={(value) => {
							setContainerAppName(value);
							setContainerId(
								data?.find((container) => container.name === value)
									?.containerId,
							);
						}}
						value={containerAppName}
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
					<Button
						variant="outline"
						className="h-9"
						isLoading={isRestarting}
						disabled={!containerId}
						onClick={async () => {
							if (!containerId) return;
							await restart({ containerId }).then(() => {
								toast.success("Container restarted");
							});
						}}
					>
						<RefreshCw />
						Restart
					</Button>
				</>
			}
		/>
	);
};
