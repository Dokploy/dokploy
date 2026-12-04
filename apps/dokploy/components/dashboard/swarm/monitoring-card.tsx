import {
	Activity,
	KeyRound,
	Loader2,
	Monitor,
	Server,
	Settings,
	WorkflowIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { api } from "@/utils/api";
import { NodeCard } from "./details/details-card";

interface Props {
	serverId?: string;
}

export default function SwarmMonitorCard({ serverId }: Props) {
	const { data: nodes, isPending } = api.swarm.getNodes.useQuery({
		serverId,
	});
	const secretCount = api.dockerSecret.count.useQuery(
		{ serverId },
		{ retry: false },
	);

	const totalNodes = nodes?.length ?? 0;
	const activeNodes = nodes?.filter((node) => node.Status === "Ready") ?? [];
	const managerNodes =
		nodes?.filter(
			(node) =>
				node.ManagerStatus === "Leader" || node.ManagerStatus === "Reachable",
		) ?? [];

	return (
		<Card className="h-full bg-sidebar p-1.5 sm:p-2.5 rounded-xl mx-auto w-full">
			<div className="rounded-xl bg-background shadow-md p-6 flex flex-col gap-4">
				<header className="flex items-center flex-wrap gap-4 justify-between">
					<div className="space-y-1">
						<CardTitle className="text-xl flex flex-row gap-2">
							<WorkflowIcon className="size-6 text-muted-foreground self-center" />
							Docker Swarm Overview
						</CardTitle>
						<p className="text-sm text-muted-foreground">
							Monitor and manage your Docker Swarm cluster
						</p>
					</div>
					{!serverId && (
						<Button
							onClick={() =>
								window.location.replace(
									"/dashboard/docker?tab=swarm&subtab=nodes",
								)
							}
						>
							<Settings className="mr-2 h-4 w-4" />
							Manage Cluster
						</Button>
					)}
				</header>

				{isPending ? (
					<div className="flex flex-row gap-2 items-center justify-center text-sm text-muted-foreground min-h-[45vh]">
						<span>Loading...</span>
						<Loader2 className="animate-spin size-4" />
					</div>
				) : !nodes ? (
					<div className="flex items-center justify-center min-h-[45vh] text-destructive">
						<span>Failed to load data</span>
					</div>
				) : (
					<>
						<div className="grid gap-6 md:grid-cols-2 xl:grid-cols-4">
							<Card className="bg-background">
								<CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
									<CardTitle className="text-sm font-medium">
										Total Nodes
									</CardTitle>
									<div className="p-2 bg-emerald-600/20 text-emerald-600 rounded-md">
										<Server className="h-4 w-4 text-muted-foreground dark:text-emerald-600" />
									</div>
								</CardHeader>
								<CardContent>
									<div className="text-2xl font-bold">{totalNodes}</div>
								</CardContent>
							</Card>

							<Card className="bg-background">
								<CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
									<div className="flex items-center gap-2">
										<CardTitle className="text-sm font-medium">
											Active Nodes
										</CardTitle>
										<Badge variant="green">Online</Badge>
									</div>
									<div className="p-2 bg-emerald-600/20 text-emerald-600 rounded-md">
										<Activity className="h-4 w-4 text-muted-foreground dark:text-emerald-600" />
									</div>
								</CardHeader>
								<CardContent>
									<TooltipProvider>
										<Tooltip>
											<TooltipTrigger>
												<div className="text-2xl font-bold">
													{activeNodes.length} / {totalNodes}
												</div>
											</TooltipTrigger>
											<TooltipContent>
												<div className="max-h-48 overflow-y-auto">
													{activeNodes.map((node) => (
														<div
															key={node.ID}
															className="flex items-center gap-2"
														>
															{node.Hostname}
														</div>
													))}
												</div>
											</TooltipContent>
										</Tooltip>
									</TooltipProvider>
								</CardContent>
							</Card>

							<Card className="bg-background">
								<CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
									<div className="flex items-center gap-2">
										<CardTitle className="text-sm font-medium">
											Manager Nodes
										</CardTitle>
										<Badge variant="green">Online</Badge>
									</div>
									<div className="p-2 bg-emerald-600/20 text-emerald-600 rounded-md">
										<Monitor className="h-4 w-4 text-muted-foreground dark:text-emerald-600" />
									</div>
								</CardHeader>
								<CardContent>
									<TooltipProvider>
										<Tooltip>
											<TooltipTrigger>
												<div className="text-2xl font-bold">
													{managerNodes.length} / {totalNodes}
												</div>
											</TooltipTrigger>
											<TooltipContent>
												<div className="max-h-48 overflow-y-auto">
													{managerNodes.map((node) => (
														<div
															key={node.ID}
															className="flex items-center gap-2"
														>
															{node.Hostname}
														</div>
													))}
												</div>
											</TooltipContent>
										</Tooltip>
									</TooltipProvider>
								</CardContent>
							</Card>
							<Card className="bg-background">
								<CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
									<CardTitle className="text-sm font-medium">
										Total Secrets
									</CardTitle>
									<div className="p-2 bg-emerald-600/20 text-emerald-600 rounded-md">
										<KeyRound className="h-4 w-4 text-muted-foreground dark:text-emerald-600" />
									</div>
								</CardHeader>
								<CardContent>
									{secretCount.isPending ? (
										<Loader2
											className="size-5 animate-spin"
											aria-label="Loading secret count"
										/>
									) : secretCount.error ? (
										<TooltipProvider>
											<Tooltip>
												<TooltipTrigger asChild>
													<Button
														variant="ghost"
														size="sm"
														className="-ml-3 text-muted-foreground"
														aria-label="Retry secret count"
														onClick={() => secretCount.refetch()}
													>
														Unavailable
													</Button>
												</TooltipTrigger>
												<TooltipContent>
													{secretCount.error.message}
												</TooltipContent>
											</Tooltip>
										</TooltipProvider>
									) : (
										<div
											className="text-2xl font-bold"
											data-testid="swarm-secret-count"
										>
											{secretCount.data.total}
										</div>
									)}
								</CardContent>
							</Card>
						</div>

						<div className="grid grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3 gap-4">
							{nodes.map((node) => (
								<NodeCard key={node.ID} node={node} serverId={serverId} />
							))}
						</div>
					</>
				)}
			</div>
		</Card>
	);
}
