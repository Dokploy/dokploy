import { lazy, Suspense, useEffect, useState } from "react";
import { ContainerSelect } from "~/components/dashboard/docker/logs/container-select";
import { resolveContainerSelection } from "~/components/dashboard/docker/logs/utils";
import { api } from "~/utils/api";
export const DockerLogs = lazy(() =>
	import("~/components/dashboard/docker/logs/docker-logs-id").then((e) => ({
		default: e.DockerLogsId,
	})),
);

export const badgeStateColor = (state: string) => {
	switch (state) {
		case "running":
		case "ready":
			return "green";
		case "exited":
		case "shutdown":
			return "red";
		case "accepted":
		case "created":
			return "blue";
		default:
			return "default";
	}
};

interface Props {
	appName: string;
	serverId?: string;
	serviceId?: string;
}

export const ShowDockerLogs = ({ appName, serverId, serviceId }: Props) => {
	const [containerId, setContainerId] = useState<string | undefined>();
	const [option, setOption] = useState<"swarm" | "native">("native");

	const { data: services, isPending: servicesLoading } =
		api.docker.getServiceContainersByAppName.useQuery(
			{
				appName,
				serverId,
			},
			{
				enabled: !!appName && option === "swarm",
			},
		);

	const { data: containers, isPending: containersLoading } =
		api.docker.getContainersByAppNameMatch.useQuery(
			{
				appName,
				serverId,
			},
			{
				enabled: !!appName && option === "native",
			},
		);

	const availableContainers = option === "native" ? containers : services;

	useEffect(() => {
		setContainerId((currentContainerId) =>
			resolveContainerSelection(currentContainerId, availableContainers),
		);
	}, [availableContainers]);

	const isLoading = option === "native" ? containersLoading : servicesLoading;

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-3">
			<ContainerSelect
				containers={availableContainers}
				value={containerId}
				onChange={setContainerId}
				isLoading={isLoading}
				mode={option}
				onModeChange={(next) => {
					setContainerId(undefined);
					setOption(next);
				}}
			/>
			{option === "swarm" &&
				services?.find((c) => c.containerId === containerId)?.error && (
					<p className="rounded-md border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-400">
						{services?.find((c) => c.containerId === containerId)?.error}
					</p>
				)}
			<Suspense>
				<DockerLogs
					serverId={serverId || ""}
					containerId={containerId || "select-a-container"}
					runType={option}
					serviceId={serviceId}
					fill
				/>
			</Suspense>
		</div>
	);
};
