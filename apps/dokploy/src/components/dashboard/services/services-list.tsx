import { sortOverviewServices } from "@dokploy/server/services/overview-shared";
import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { Boxes, MoreVertical, Rocket, SearchX, Square } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ServiceIcon } from "~/components/dashboard/project/service-badge";
import { ServiceStatus } from "~/components/dashboard/project/service-status";
import { getSource } from "~/components/dashboard/project/services";
import {
	EmptyState,
	LIST_ROW,
	LIST_TD,
	ListLoader,
	ListTable,
} from "~/components/shared/list-states";
import { SERVICE_TYPE_OPTIONS } from "~/components/shared/service-type-icon";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";
import { ListFilters } from "./list-filters";
import type { ListProps } from "./services-page";
import { SortHeader } from "./sort-header";

type Service = RouterOutputs["overview"]["services"][number];

const PAGE_SIZE = 100;
const LOCAL_SERVER = "local";
const LOCAL_SERVER_LABEL = "Dokploy server";

const STATUSES = [
	{ value: "done", label: "Running" },
	{ value: "running", label: "Deploying" },
	{ value: "error", label: "Failed" },
	{ value: "idle", label: "Idle" },
];

const COLUMNS = [
	{ column: "name", label: "Service", first: "asc" },
	{ column: "status", label: "Status", first: "asc" },
	{ column: "server", label: "Server", first: "asc" },
	{ column: "lastDeploy", label: "Last deploy", first: "desc" },
] as const;

const STATUS_ORDER = ["error", "running", "done", "idle"];

const sortServices = (services: Service[], sort?: string) => {
	const recent = sortOverviewServices(services, "lastDeploy-desc");
	const [key, direction] = sort?.split("-") ?? [];
	const sign = direction === "desc" ? -1 : 1;
	switch (key) {
		case "name":
			return sortOverviewServices(
				services,
				sign === 1 ? "name-asc" : "name-desc",
			);
		case "lastDeploy":
			return sign === 1
				? sortOverviewServices(services, "lastDeploy-asc")
				: recent;
		case "status":
			return recent.sort(
				(a, b) =>
					sign *
					(STATUS_ORDER.indexOf(a.status ?? "idle") -
						STATUS_ORDER.indexOf(b.status ?? "idle")),
			);
		case "server":
			return recent.sort(
				(a, b) =>
					sign *
					(a.serverName ?? LOCAL_SERVER_LABEL).localeCompare(
						b.serverName ?? LOCAL_SERVER_LABEL,
					),
			);
		default:
			return recent.sort(
				(a, b) => Number(b.status === "error") - Number(a.status === "error"),
			);
	}
};

export const ServicesList = ({ search, onSearchChange }: ListProps) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const {
		data: services,
		isPending,
		error,
	} = api.overview.services.useQuery(undefined, { refetchInterval: 10000 });
	const { runServiceAction } = useServiceActions();
	const [limit, setLimit] = useState(PAGE_SIZE);
	const [confirm, setConfirm] = useState<{
		service: Service;
		action: "deploy" | "stop";
	} | null>(null);
	const canDeploy = !!permissions?.deployment.create;

	const sorted = useMemo(
		() => sortServices(services ?? [], search.sort),
		[services, search.sort],
	);

	if (isPending) return <ListLoader rows={6} />;
	if (error) {
		return <p className="text-sm text-destructive">{error.message}</p>;
	}
	if (services.length === 0) {
		return (
			<EmptyState
				icon={Boxes}
				title="No services yet"
				description="Services from all your projects show up here."
				action={
					<Button size="sm" asChild>
						<Link to="/projects">Go to projects</Link>
					</Button>
				}
			/>
		);
	}

	const projects = new Map(services.map((s) => [s.projectId, s.projectName]));
	const servers = new Map(
		services.map((s) => [
			s.serverId ?? LOCAL_SERVER,
			s.serverName ?? LOCAL_SERVER_LABEL,
		]),
	);
	const types = new Set(services.map((s) => s.type));

	const term = search.q?.trim().toLowerCase() ?? "";
	const matching = sorted.filter(
		(service) =>
			(!search.project || service.projectId === search.project) &&
			(!search.type || service.type === search.type) &&
			(!search.server ||
				(service.serverId ?? LOCAL_SERVER) === search.server) &&
			[
				service.name,
				service.appName,
				service.projectName,
				service.serverName ?? LOCAL_SERVER_LABEL,
			].some((value) => value.toLowerCase().includes(term)),
	);
	const shown = matching.filter(
		(service) => !search.status || (service.status ?? "idle") === search.status,
	);

	const runAction = async (service: Service, action: "deploy" | "stop") => {
		await runServiceAction(action, service)
			.then(() =>
				toast.success(
					`${action === "deploy" ? "Deploy" : "Stop"} requested for ${service.name}`,
				),
			)
			.catch((e: Error) => toast.error(e.message));
		await utils.overview.services.invalidate();
	};

	return (
		<>
			<ListFilters
				search={search}
				onSearchChange={onSearchChange}
				placeholder="Search services"
				statuses={[
					{ label: "All", count: matching.length },
					...STATUSES.map((status) => ({
						...status,
						count: matching.filter((s) => (s.status ?? "idle") === status.value)
							.length,
					})),
				]}
				filters={[
					{
						key: "project",
						label: "Project",
						all: "All projects",
						options: [...projects].map(([value, label]) => ({ value, label })),
					},
					{
						key: "type",
						label: "Type",
						all: "All types",
						options: SERVICE_TYPE_OPTIONS.filter(({ value }) =>
							types.has(value),
						),
					},
					{
						key: "server",
						label: "Server",
						all: "All servers",
						options: [...servers].map(([value, label]) => ({ value, label })),
					},
				]}
			/>
			{shown.length === 0 ? (
				<EmptyState
					icon={SearchX}
					title="No services match"
					action={
						<Button
							size="sm"
							variant="outline"
							onClick={() =>
								onSearchChange({
									q: undefined,
									status: undefined,
									project: undefined,
									type: undefined,
									server: undefined,
								})
							}
						>
							Clear filters
						</Button>
					}
				/>
			) : (
				<ListTable
					className="max-lg:[&_:is(th,td):nth-child(3)]:hidden max-md:[&_:is(th,td):nth-child(4)]:hidden"
					columns={[
						...COLUMNS.map((column) => (
							<SortHeader
								key={column.column}
								{...column}
								sort={search.sort}
								onSortChange={(sort) => onSearchChange({ sort })}
							/>
						)),
						<span key="actions" className="sr-only">
							Actions
						</span>,
					]}
				>
					{shown.slice(0, limit).map((service) => (
						<tr key={service.id} className={cn(LIST_ROW, "relative")}>
							<td className={LIST_TD}>
								<div className="flex items-center gap-3">
									<ServiceIcon
										service={{
											type: service.type,
											icon: service.icon,
											source: service.source
												? getSource(service.type, service.source)
												: undefined,
										}}
										className="size-5 shrink-0"
									/>
									<div className="flex min-w-0 flex-col gap-0.5">
										<Link
											to="/project/$projectId"
											params={{ projectId: service.projectId }}
											search={{
												environmentId: service.environmentId,
												service: service.id,
											}}
											className="text-sm font-medium after:absolute after:inset-0"
										>
											{service.name}
										</Link>
										<span className="text-xs text-muted-foreground">
											{service.projectName} / {service.environmentName}
										</span>
									</div>
								</div>
							</td>
							<td className={cn(LIST_TD, "whitespace-nowrap")}>
								<ServiceStatus status={service.status} />
							</td>
							<td className={cn(LIST_TD, "text-muted-foreground")}>
								{service.serverName ?? LOCAL_SERVER_LABEL}
							</td>
							<td
								className={cn(
									LIST_TD,
									"whitespace-nowrap text-muted-foreground",
								)}
							>
								{service.lastDeployAt
									? formatDistanceToNow(new Date(service.lastDeployAt), {
											addSuffix: true,
										})
									: "—"}
							</td>
							<td className={LIST_TD}>
								{canDeploy && (
									<DropdownMenu>
										<DropdownMenuTrigger asChild>
											<Button
												variant="outline"
												size="icon-sm"
												className="relative z-10 text-muted-foreground"
												aria-label={`Actions for ${service.name}`}
											>
												<MoreVertical className="size-4" />
											</Button>
										</DropdownMenuTrigger>
										<DropdownMenuContent align="end">
											<DropdownMenuItem
												onSelect={() =>
													setConfirm({ service, action: "deploy" })
												}
											>
												<Rocket />
												Deploy
											</DropdownMenuItem>
											<DropdownMenuItem
												variant="destructive"
												onSelect={() => setConfirm({ service, action: "stop" })}
											>
												<Square />
												Stop
											</DropdownMenuItem>
										</DropdownMenuContent>
									</DropdownMenu>
								)}
							</td>
						</tr>
					))}
				</ListTable>
			)}
			{shown.length > limit && (
				<Button
					variant="outline"
					size="sm"
					className="self-center"
					onClick={() => setLimit(limit + PAGE_SIZE)}
				>
					Show more ({shown.length - limit} left)
				</Button>
			)}
			<AlertDialog
				open={!!confirm}
				onOpenChange={(open) => !open && setConfirm(null)}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{confirm?.action === "stop" ? "Stop" : "Deploy"}{" "}
							{confirm?.service.name}?
						</AlertDialogTitle>
						<AlertDialogDescription>
							{confirm?.action === "stop"
								? "The service will stop serving traffic until it is started again."
								: "This starts a new deployment of the service."}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							variant={confirm?.action === "stop" ? "destructive" : "default"}
							onClick={() =>
								confirm && runAction(confirm.service, confirm.action)
							}
						>
							{confirm?.action === "stop" ? "Stop" : "Deploy"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
};
