import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { ShowDiskUsage } from "~/components/dashboard/docker/disk-usage/show-disk-usage";
import { ShowDockerEvents } from "~/components/dashboard/docker/events/show-docker-events";
import { ShowHealth } from "~/components/dashboard/docker/health/show-health";
import { ShowImages } from "~/components/dashboard/docker/images/show-images";
import { ShowContainers } from "~/components/dashboard/docker/show/show-containers";
import { ShowVolumes } from "~/components/dashboard/docker/volumes/show-volumes";
import { ShowNetworks } from "~/components/dashboard/networks/show-networks";
import { ShowClusterMesh } from "~/components/dashboard/settings/cluster/mesh/show-cluster-mesh";
import { ShowNodes } from "~/components/dashboard/settings/cluster/nodes/show-nodes";
import { ShowSwarmContainers } from "~/components/dashboard/swarm/containers/show-swarm-containers";
import SwarmMonitorCard from "~/components/dashboard/swarm/monitoring-card";
import { ServerFilter } from "~/components/shared/server-filter";
import { Card } from "~/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { api } from "~/utils/api";

const DEFAULT_TAB = "containers";
const DEFAULT_SWARM_TAB = "overview";

export const Route = createFileRoute("/dashboard/docker")({
	validateSearch: (
		search: Record<string, unknown>,
	): { tab?: string; subtab?: string; serverId?: string } => ({
		tab: typeof search.tab === "string" ? search.tab : undefined,
		subtab: typeof search.subtab === "string" ? search.subtab : undefined,
		serverId: typeof search.serverId === "string" ? search.serverId : undefined,
	}),
	beforeLoad: async ({ context }) => {
		const permissions = await context.trpc.user.getPermissions
			.fetch()
			.catch(() => null);
		if (permissions && !permissions.docker.read) {
			throw redirect({ to: "/" });
		}
	},
	loader: async ({ context }) => {
		await context.trpc.project.all.prefetch();
	},
	component: Dashboard,
});

function Dashboard() {
	const {
		tab: queryTab = DEFAULT_TAB,
		subtab: activeSwarmTab = DEFAULT_SWARM_TAB,
	} = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const { data: permissions } = api.user.getPermissions.useQuery();
	// Host-level diagnostics, so this needs server.read on top of docker.read.
	const canSeeHealth = !!permissions?.docker.read && !!permissions?.server.read;

	const activeTab =
		queryTab === "health" && !canSeeHealth ? DEFAULT_TAB : queryTab;

	const setTab = (value: string) => {
		navigate({
			search: ({ tab: _current, subtab: _subtab, ...prev }) =>
				value === DEFAULT_TAB ? prev : { ...prev, tab: value },
			replace: true,
		});
	};

	const setSwarmTab = (value: string) => {
		navigate({
			search: ({ subtab: _current, ...prev }) =>
				value === DEFAULT_SWARM_TAB ? prev : { ...prev, subtab: value },
			replace: true,
		});
	};

	return (
		<ServerFilter>
			{(serverId) => (
				<Tabs value={activeTab} onValueChange={setTab}>
					<TabsList>
						<TabsTrigger value="containers">Containers</TabsTrigger>
						<TabsTrigger value="swarm">Swarm</TabsTrigger>
						<TabsTrigger value="images">Images</TabsTrigger>
						<TabsTrigger value="volumes">Volumes</TabsTrigger>
						<TabsTrigger value="networks">Networks</TabsTrigger>
						<TabsTrigger value="events">Events</TabsTrigger>
						<TabsTrigger value="disk-usage">Disk Usage</TabsTrigger>
						{canSeeHealth && <TabsTrigger value="health">Health</TabsTrigger>}
					</TabsList>
					<TabsContent value="containers">
						<ShowContainers serverId={serverId} />
					</TabsContent>
					<TabsContent value="swarm">
						<Tabs value={activeSwarmTab} onValueChange={setSwarmTab}>
							<TabsList>
								<TabsTrigger value="overview">Overview</TabsTrigger>
								<TabsTrigger value="containers">Containers</TabsTrigger>
								<TabsTrigger value="nodes">Nodes</TabsTrigger>
							</TabsList>
							<TabsContent value="overview">
								<SwarmMonitorCard serverId={serverId} />
							</TabsContent>
							<TabsContent value="containers">
								<Card className="h-full bg-sidebar p-1.5 sm:p-2.5 rounded-xl mx-auto w-full">
									<div className="rounded-xl bg-background shadow-md p-4 sm:p-6">
										<ShowSwarmContainers serverId={serverId} />
									</div>
								</Card>
							</TabsContent>
							<TabsContent value="nodes">
								<div className="flex flex-col gap-4">
									<ShowClusterMesh serverId={serverId} />
									<ShowNodes serverId={serverId} />
								</div>
							</TabsContent>
						</Tabs>
					</TabsContent>
					<TabsContent value="images">
						<ShowImages serverId={serverId} />
					</TabsContent>
					<TabsContent value="volumes">
						<ShowVolumes serverId={serverId} />
					</TabsContent>
					<TabsContent value="networks">
						<ShowNetworks serverId={serverId} />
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
			)}
		</ServerFilter>
	);
}
