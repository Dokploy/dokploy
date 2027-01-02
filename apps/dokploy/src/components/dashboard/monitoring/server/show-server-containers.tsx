import {
	Box,
	Clock,
	Cpu,
	Hourglass,
	Layers,
	MemoryStick,
	Network,
	ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { SortHeader } from "~/components/dashboard/services/sort-header";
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
import type { RouterOutputs } from "~/utils/api";
import { ContainerMonitoring } from "../container/show-container-monitoring";
import { formatBytes, formatPercent, formatRate } from "./metric-chart";
import { sortContainers } from "./sort-containers";

const COLUMNS = [
	{ column: "name", label: "Name", first: "asc", icon: Box },
	{ column: "cpu", label: "CPU", first: "desc", icon: Cpu },
	{ column: "memory", label: "Memory", first: "desc", icon: MemoryStick },
	{ column: "net", label: "Net", first: "desc", icon: Network },
	{ column: "health", label: "Health", first: "asc", icon: ShieldCheck },
	{ column: "image", label: "Image", first: "asc", icon: Layers },
	{ column: "status", label: "Status", first: "asc", icon: Hourglass },
] as const;

interface Props {
	serverId?: string;
	containers: RouterOutputs["server"]["getAgentLatestContainers"]["containers"];
	timestamp: number | null;
	sort?: string;
	onSortChange: (sort?: string) => void;
}

export const ShowServerContainers = ({
	serverId,
	containers,
	timestamp,
	sort = "cpu-desc",
	onSortChange,
}: Props) => {
	const [selected, setSelected] = useState<string | null>(null);
	const [filter, setFilter] = useState("");

	const query = filter.toLowerCase();
	const rows = sortContainers(
		containers.filter((container) =>
			[container.name, container.image, container.service ?? ""].some((value) =>
				value.toLowerCase().includes(query),
			),
		),
		sort,
	);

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
									{COLUMNS.map(({ icon: Icon, ...column }) => (
										<TableHead key={column.column}>
											<SortHeader
												{...column}
												icon={<Icon className="size-4" />}
												sort={sort}
												onSortChange={onSortChange}
												className="flex normal-case"
											/>
										</TableHead>
									))}
									<TableHead>
										<span className="flex items-center gap-1.5">
											<Clock className="size-4" />
											Updated
										</span>
									</TableHead>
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
