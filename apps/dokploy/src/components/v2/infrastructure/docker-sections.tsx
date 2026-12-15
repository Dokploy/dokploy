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

const SUB_LIST = "h-auto max-w-full justify-start gap-1 bg-transparent p-0";
const SUB_TRIGGER =
	"h-7 flex-none px-2.5 text-[13px] font-normal data-active:bg-foreground/10 data-active:shadow-none dark:data-active:border-transparent dark:data-active:bg-foreground/10";

interface Props {
	serverId?: string;
}

export const ContainersSection = ({ serverId }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	// Host-level diagnostics, so this needs server.read on top of docker.read.
	const canSeeHealth = !!permissions?.docker.read && !!permissions?.server.read;

	return (
		<Tabs defaultValue="containers">
			<TabsList className={SUB_LIST}>
				<TabsTrigger className={SUB_TRIGGER} value="containers">
					Containers
				</TabsTrigger>
				<TabsTrigger className={SUB_TRIGGER} value="images">
					Images
				</TabsTrigger>
				<TabsTrigger className={SUB_TRIGGER} value="volumes">
					Volumes
				</TabsTrigger>
				<TabsTrigger className={SUB_TRIGGER} value="events">
					Events
				</TabsTrigger>
				<TabsTrigger className={SUB_TRIGGER} value="disk-usage">
					Disk Usage
				</TabsTrigger>
				{canSeeHealth && (
					<TabsTrigger className={SUB_TRIGGER} value="health">
						Health
					</TabsTrigger>
				)}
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
		<TabsList className={SUB_LIST}>
			<TabsTrigger className={SUB_TRIGGER} value="overview">
				Overview
			</TabsTrigger>
			<TabsTrigger className={SUB_TRIGGER} value="containers">
				Containers
			</TabsTrigger>
			<TabsTrigger className={SUB_TRIGGER} value="nodes">
				Nodes
			</TabsTrigger>
		</TabsList>
		<TabsContent value="overview">
			<SwarmMonitorCard serverId={serverId} />
		</TabsContent>
		<TabsContent value="containers">
			<div>
				<ShowSwarmContainers serverId={serverId} />
			</div>
		</TabsContent>
		<TabsContent value="nodes">
			<ShowNodes serverId={serverId} />
		</TabsContent>
	</Tabs>
);
