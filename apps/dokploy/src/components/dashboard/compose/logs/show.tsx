import { Loader2 } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { badgeStateColor } from "~/components/dashboard/application/logs/show";
import { resolveContainerSelection } from "~/components/dashboard/docker/logs/utils";
import { AlertBlock } from "~/components/shared/alert-block";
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
import { DEMO_HIDDEN_MESSAGE } from "~/lib/demo";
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
	const { data: demo } = api.settings.demo.useQuery();
	const { data, isPending } = api.docker.getContainersByAppNameMatch.useQuery(
		{
			appName,
			appType,
			serverId,
		},
		{
			enabled: !demo && !!appName,
			refetchInterval: 5000,
		},
	);
	const [containerId, setContainerId] = useState<string | undefined>();

	useEffect(() => {
		setContainerId((currentContainerId) =>
			resolveContainerSelection(currentContainerId, data),
		);
	}, [data]);

	if (demo) {
		return <AlertBlock type="info">{DEMO_HIDDEN_MESSAGE}</AlertBlock>;
	}

	return (
		<Card className="bg-background">
			<CardHeader>
				<CardTitle className="text-xl">Logs</CardTitle>
				<CardDescription>
					Watch the logs of the application in real time
				</CardDescription>
			</CardHeader>

			<CardContent className="flex flex-col gap-4">
				<Label>Select a container to view logs</Label>
				<Select onValueChange={setContainerId} value={containerId}>
					<SelectTrigger>
						{isPending ? (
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
							{data?.map((container) => (
								<SelectItem
									key={container.containerId}
									value={container.containerId}
								>
									{container.name} ({container.containerId}){" "}
									<Badge variant={badgeStateColor(container.state)}>
										{container.state}
									</Badge>
									{container.status ? ` ${container.status}` : ""}
								</SelectItem>
							))}
							<SelectLabel>Containers ({data?.length})</SelectLabel>
						</SelectGroup>
					</SelectContent>
				</Select>
				<Suspense>
					<DockerLogs
						serverId={serverId || ""}
						containerId={containerId || "select-a-container"}
						runType="native"
						serviceId={serviceId}
					/>
				</Suspense>
			</CardContent>
		</Card>
	);
};
