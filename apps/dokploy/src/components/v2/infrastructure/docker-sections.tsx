import { ShowDiskUsage } from "~/components/dashboard/docker/disk-usage/show-disk-usage";
import { ShowDockerEvents } from "~/components/dashboard/docker/events/show-docker-events";
import { ShowHealth } from "~/components/dashboard/docker/health/show-health";
import { ShowImages } from "~/components/dashboard/docker/images/show-images";
import { ShowContainers } from "~/components/dashboard/docker/show/show-containers";
import { ShowVolumes } from "~/components/dashboard/docker/volumes/show-volumes";
import { ShowNodes } from "~/components/dashboard/settings/cluster/nodes/show-nodes";
import { ShowSwarmContainers } from "~/components/dashboard/swarm/containers/show-swarm-containers";
import SwarmMonitorCard from "~/components/dashboard/swarm/monitoring-card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { api } from "~/utils/api";

interface Props {
	serverId?: string;
}

export const ContainersSection = ({ serverId }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	// Host-level diagnostics, so this needs server.read on top of docker.read.
	const canSeeHealth = !!permissions?.docker.read && !!permissions?.server.read;

	return (
		<Tabs defaultValue="containers">
			<TabsList className="max-w-full justify-start overflow-x-auto">
				<TabsTrigger value="containers">Containers</TabsTrigger>
				<TabsTrigger value="images">Images</TabsTrigger>
				<TabsTrigger value="volumes">Volumes</TabsTrigger>
				<TabsTrigger value="events">Events</TabsTrigger>
				<TabsTrigger value="disk-usage">Disk Usage</TabsTrigger>
				{canSeeHealth && <TabsTrigger value="health">Health</TabsTrigger>}
			</TabsList>
			<TabsContent value="containers">
				<ShowContainers serverId={serverId} />
			</TabsContent>
			<TabsContent value="images">
				<ShowImages serverId={serverId} />
			</TabsContent>
			<TabsContent value="volumes">
				<ShowVolumes serverId={serverId} />
			</TabsContent>
			<TabsContent value="events">
				<ShowDockerEvents serverId={serverId} />
			</TabsContent>
			<TabsContent value="disk-usage">
				<ShowDiskUsage serverId={serverId} />
			</TabsContent>
			{canSeeHealth && (
				<TabsContent value="health">
					<ShowHealth serverId={serverId} />
				</TabsContent>
			)}
		</Tabs>
	);
};

export const SwarmSection = ({ serverId }: Props) => (
	<Tabs defaultValue="overview">
		<TabsList className="max-w-full justify-start overflow-x-auto">
			<TabsTrigger value="overview">Overview</TabsTrigger>
			<TabsTrigger value="containers">Containers</TabsTrigger>
			<TabsTrigger value="nodes">Nodes</TabsTrigger>
		</TabsList>
		<TabsContent value="overview">
			<SwarmMonitorCard serverId={serverId} />
		</TabsContent>
		<TabsContent value="containers">
			<div className="border border-v2-line-2 bg-v2-surface p-4 sm:p-6 rounded-lg">
				<ShowSwarmContainers serverId={serverId} />
			</div>
		</TabsContent>
		<TabsContent value="nodes">
			<ShowNodes serverId={serverId} />
		</TabsContent>
	</Tabs>
);
