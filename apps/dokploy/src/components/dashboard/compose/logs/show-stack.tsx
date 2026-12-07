import { Loader2 } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { badgeStateColor } from "~/components/dashboard/application/logs/show";
import { resolveContainerSelection } from "~/components/dashboard/docker/logs/utils";
import { Badge } from "~/components/ui/badge";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import { Label } from "~/components/ui/label";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";
export const DockerLogs = lazy(() =>
	import("~/components/dashboard/docker/logs/docker-logs-id").then((e) => ({
		default: e.DockerLogsId,
	})),
);

interface Props {
	appName: string;
	serverId?: string;
	serviceId?: string;
}

export const ShowDockerLogsStack = ({
	appName,
	serverId,
	serviceId,
}: Props) => {
	const [option, setOption] = useState<"swarm" | "native">("native");
	const [containerId, setContainerId] = useState<string | undefined>();

	const { data: services, isPending: servicesLoading } =
		api.docker.getStackContainersByAppName.useQuery(
			{
				appName,
				serverId,
			},
			{
				enabled: !!appName && option === "swarm",
				refetchInterval: 5000,
			},
		);

	const { data, isPending: containersLoading } =
		api.docker.getContainersByAppNameMatch.useQuery(
			{
				appName,
				appType: "stack",
				serverId,
			},
			{
				enabled: !!appName && option === "native",
				refetchInterval: 5000,
			},
		);

	const containers = data?.filter((container) => container.containerId);
	const availableContainers = option === "native" ? containers : services;

	useEffect(() => {
		setContainerId((currentContainerId) =>
			resolveContainerSelection(currentContainerId, availableContainers),
		);
	}, [availableContainers]);

	// docker container logs only reaches containers on the node Dokploy talks
	// to; a replica on another node is read through its task instead.
	const selected =
		option === "native"
			? containers?.find((container) => container.containerId === containerId)
			: undefined;
	const remote = selected?.local === false && selected.taskId ? selected : null;

	const isLoading = option === "native" ? containersLoading : servicesLoading;
	const containersLength =
		option === "native" ? containers?.length : services?.length;

	return (
		<Card className="bg-background">
			<CardHeader>
				<CardTitle className="text-xl">Logs</CardTitle>
				<CardDescription>
					Watch the logs of the application in real time
				</CardDescription>
			</CardHeader>

			<CardContent className="flex flex-col gap-4">
				<div className="flex flex-row justify-between items-center gap-2">
					<Label>Select a container to view logs</Label>
					<div className="flex flex-row gap-2 items-center">
						<span className="text-sm text-muted-foreground">
							{option === "native" ? "Native" : "Swarm"}
						</span>
						<Switch
							checked={option === "native"}
							onCheckedChange={(checked) => {
								setContainerId(undefined);
								setOption(checked ? "native" : "swarm");
							}}
						/>
					</div>
				</div>
				<Select onValueChange={setContainerId} value={containerId}>
					<SelectTrigger>
						{isLoading ? (
							<div className="flex flex-row gap-2 items-center justify-center text-sm text-muted-foreground">
								<span>Loading...</span>
								<Loader2 className="animate-spin size-4" />
							</div>
						) : (
							<SelectValue placeholder="Select a container" />
						)}
					</SelectTrigger>
					<SelectContent>
						<SelectGroup>
							{option === "native" ? (
								<div>
									{containers?.map((container) => (
										<SelectItem
											key={container.containerId}
											value={container.containerId}
										>
											{container.name} ({container.containerId}
											{container.local === false ? `@${container.node}` : ""}){" "}
											<Badge variant={badgeStateColor(container.state)}>
												{container.state}
											</Badge>
											{container.status ? ` ${container.status}` : ""}
										</SelectItem>
									))}
								</div>
							) : (
								<>
									{services?.map((container) => (
										<SelectItem
											key={container.containerId}
											value={container.containerId}
										>
											{container.name} ({container.containerId}@{container.node}
											)
											<Badge variant={badgeStateColor(container.state)}>
												{container.state}
											</Badge>
											{container.currentState
												? ` ${container.currentState}`
												: ""}
										</SelectItem>
									))}
								</>
							)}

							<SelectLabel>Containers ({containersLength})</SelectLabel>
						</SelectGroup>
					</SelectContent>
				</Select>
				{option === "swarm" &&
					services?.find((c) => c.containerId === containerId)?.error && (
						<div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-sm text-destructive">
							<span className="font-medium">Error: </span>
							{services.find((c) => c.containerId === containerId)?.error}
						</div>
					)}
				{remote && (
					<p className="text-sm text-muted-foreground">
						This replica runs on {remote.node}, so its logs are read through
						Swarm (docker service logs) rather than from the container itself.
					</p>
				)}
				<Suspense>
					<DockerLogs
						serverId={serverId || ""}
						containerId={remote?.taskId ?? (containerId || "select-a-container")}
						runType={remote ? "swarm" : option}
						serviceId={serviceId}
					/>
				</Suspense>
			</CardContent>
		</Card>
	);
};
