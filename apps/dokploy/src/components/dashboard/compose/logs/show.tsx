import { lazy, Suspense, useEffect, useState } from "react";
import { ContainerSelect } from "~/components/dashboard/docker/logs/container-select";
import { resolveContainerSelection } from "~/components/dashboard/docker/logs/utils";
import { api } from "~/utils/api";
export const DockerLogs = lazy(() =>
	import("~/components/dashboard/docker/logs/docker-logs-id").then((e) => ({
		default: e.DockerLogsId,
	})),
);

interface Props {
	appName: string;
	serverId?: string;
	appType: "stack" | "docker-compose";
	serviceId?: string;
}

export const ShowDockerLogsCompose = ({
	appName,
	appType,
	serverId,
	serviceId,
}: Props) => {
	const { data, isPending } = api.docker.getContainersByAppNameMatch.useQuery(
		{
			appName,
			appType,
			serverId,
		},
		{
			enabled: !!appName,
			refetchInterval: 5000,
		},
	);
	const [containerId, setContainerId] = useState<string | undefined>();

	useEffect(() => {
		setContainerId((currentContainerId) =>
			resolveContainerSelection(currentContainerId, data),
		);
	}, [data]);

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-3">
			<ContainerSelect
				containers={data}
				value={containerId}
				onChange={setContainerId}
				isLoading={isPending}
			/>
			<Suspense>
				<DockerLogs
					serverId={serverId || ""}
					containerId={containerId || "select-a-container"}
					runType={"native"}
					serviceId={serviceId}
					fill
				/>
			</Suspense>
		</div>
	);
};
