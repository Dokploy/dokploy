import {
	Box,
	Clock,
	Cpu,
	Folder,
	Hourglass,
	Layers,
	MemoryStick,
	Network,
	ShieldCheck,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Badge } from "~/components/ui/badge";
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "~/components/ui/table";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";
import { ContainerMonitoring } from "../container/show-container-monitoring";
import { formatBytes, formatPercent, formatRate } from "./metric-chart";
import {
	findOwner,
	listServiceOwners,
	type ServiceOwner,
} from "./project-usage";

const Head = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => (
	<TableHead>
		<span className="flex items-center gap-1.5">
			{icon}
			{children}
		</span>
	</TableHead>
);

const OwnerCell = ({ owner }: { owner?: ServiceOwner }) => (
	<TableCell className="whitespace-nowrap">
		{owner ? (
			<div className="flex flex-col">
				<span>{owner.projectName}</span>
				<span className="text-xs text-muted-foreground">
					{owner.environmentName} / {owner.serviceName}
				</span>
			</div>
		) : (
			<span className="text-muted-foreground">-</span>
		)}
	</TableCell>
);

interface Props {
	serverId?: string;
	containers: RouterOutputs["server"]["getAgentLatestContainers"]["containers"];
	timestamp: number | null;
}

export const ShowServerContainers = ({
	serverId,
	containers,
	timestamp,
}: Props) => {
	const [selected, setSelected] = useState<string | null>(null);
	const [filter, setFilter] = useState("");
	const { data: projects } = api.project.all.useQuery();

	const owners = listServiceOwners(projects ?? []);
	const ownerById = new Map(
		containers.map((container) => [container.id, findOwner(container, owners)]),
	);
	const query = filter.toLowerCase();
	const rows = containers.filter((container) => {
		const owner = ownerById.get(container.id);
		return [
			container.name,
			container.image,
			container.service ?? "",
			owner?.projectName ?? "",
			owner?.serviceName ?? "",
		].some((value) => value.toLowerCase().includes(query));
	});

	return (
		<Card className="bg-transparent">
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					All Containers
					{!!containers.length && (
						<Badge variant="secondary">{containers.length}</Badge>
					)}
				</CardTitle>
				<CardDescription>
					Click on a container to view its history.
				</CardDescription>
				<CardAction>
					<Input
						placeholder="Filter..."
						value={filter}
						onChange={(e) => setFilter(e.target.value)}
						className="h-9 w-56"
					/>
				</CardAction>
			</CardHeader>
			<CardContent>
				{!rows.length ? (
					<p className="py-6 text-center text-sm text-muted-foreground">
						{containers.length
							? "No containers match the filter."
							: "No running containers reported yet."}
					</p>
				) : (
					<div className="overflow-x-auto rounded-lg border">
						<Table>
							<TableHeader>
								<TableRow>
									<Head icon={<Box className="size-4" />}>Name</Head>
									<Head icon={<Folder className="size-4" />}>Project</Head>
									<Head icon={<Cpu className="size-4" />}>CPU</Head>
									<Head icon={<MemoryStick className="size-4" />}>Memory</Head>
									<Head icon={<Network className="size-4" />}>Net</Head>
									<Head icon={<ShieldCheck className="size-4" />}>Health</Head>
									<Head icon={<Layers className="size-4" />}>Image</Head>
									<Head icon={<Hourglass className="size-4" />}>Status</Head>
									<Head icon={<Clock className="size-4" />}>Updated</Head>
								</TableRow>
							</TableHeader>
							<TableBody>
								{rows.map((container) => (
									<TableRow
										key={container.id}
										className="cursor-pointer"
										onClick={() =>
											setSelected(container.service || container.name)
										}
									>
										<TableCell className="max-w-[240px] truncate font-medium">
											{container.name}
										</TableCell>
										<OwnerCell owner={ownerById.get(container.id)} />
										<TableCell>{formatPercent(container.cpu)}</TableCell>
										<TableCell>{formatBytes(container.memUsed)}</TableCell>
										<TableCell className="whitespace-nowrap">
											{formatRate(container.netRx + container.netTx)}
										</TableCell>
										<TableCell>
											<Badge variant="outline" className="gap-1.5">
												<span
													className={cn(
														"size-1.5 rounded-full",
														container.health === "healthy" && "bg-green-500",
														container.health === "unhealthy" &&
															"bg-destructive",
														container.health === "starting" && "bg-yellow-500",
														!container.health && "bg-muted-foreground",
													)}
												/>
												{container.health
													? container.health.charAt(0).toUpperCase() +
														container.health.slice(1)
													: "None"}
											</Badge>
										</TableCell>
										<TableCell className="max-w-[220px] truncate text-muted-foreground">
											{container.image}
										</TableCell>
										<TableCell className="capitalize">
											{container.state}
										</TableCell>
										<TableCell className="whitespace-nowrap text-muted-foreground">
											{timestamp
												? new Date(timestamp).toLocaleTimeString()
												: "-"}
										</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					</div>
				)}
			</CardContent>
			<Dialog
				open={!!selected}
				onOpenChange={(open) => !open && setSelected(null)}
			>
				<DialogContent className="sm:max-w-7xl max-h-[90vh] overflow-y-auto">
					{selected && (
						<div className="flex flex-col gap-4 pt-4">
							<ContainerMonitoring appName={selected} serverId={serverId} />
						</div>
					)}
				</DialogContent>
			</Dialog>
		</Card>
	);
};
