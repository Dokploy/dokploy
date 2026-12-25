import { formatDistanceToNow } from "date-fns";
import { GlobeIcon, MoreHorizontal, SearchX } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ListFilters } from "~/components/dashboard/services/list-filters";
import type { ServicesSearch } from "~/components/dashboard/services/services-page";
import { SortHeader } from "~/components/dashboard/services/sort-header";
import {
	EmptyState,
	LIST_ROW,
	LIST_TD,
	ListTable,
} from "~/components/shared/list-states";
import { SERVICE_TYPE_OPTIONS } from "~/components/shared/service-type-icon";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { ServiceBadge } from "./service-badge";
import { ServiceStatus } from "./service-status";
import type { CanvasService, ServiceNodeAction } from "./services";

interface Props {
	layout: "grid" | "list";
	services: CanvasService[];
	selectedId?: string;
	canDeploy: boolean;
	controls: ReactNode;
	canCheck: boolean;
	checkedIds: string[];
	onCheck: (ids: string[], value: boolean) => void;
	onOpen: (serviceId: string, tab?: string) => void;
	onAction: (service: CanvasService, action: ServiceNodeAction) => void;
	onDelete?: (service: CanvasService) => void;
}

const LOCAL_SERVER = "Dokploy server";

const STATUSES = [
	{ value: "done", label: "Running" },
	{ value: "running", label: "Deploying" },
	{ value: "error", label: "Failed" },
	{ value: "idle", label: "Idle" },
];

const STATUS_ORDER = ["error", "running", "done", "idle"];

const COLUMNS = [
	{ column: "name", label: "Service", first: "asc" },
	{ column: "status", label: "Status", first: "asc" },
	{ column: "server", label: "Server", first: "asc" },
	{ column: "created", label: "Created", first: "desc" },
] as const;

const GRID_SORTS = [
	{ value: "name-asc", label: "Name" },
	{ value: "status-asc", label: "Status" },
	{ value: "created-desc", label: "Newest first" },
	{ value: "created-asc", label: "Oldest first" },
];

const kindOf = (service: CanvasService) =>
	SERVICE_TYPE_OPTIONS.find((o) => o.value === service.type)?.label;

const compareBy = (key: string, a: CanvasService, b: CanvasService) => {
	switch (key) {
		case "status":
			return (
				STATUS_ORDER.indexOf(a.status ?? "idle") -
				STATUS_ORDER.indexOf(b.status ?? "idle")
			);
		case "server":
			return (a.serverName ?? LOCAL_SERVER).localeCompare(
				b.serverName ?? LOCAL_SERVER,
			);
		case "created":
			return a.createdAt.localeCompare(b.createdAt);
		default:
			return a.name.localeCompare(b.name);
	}
};

export const ServicesList = ({
	layout,
	services,
	selectedId,
	canDeploy,
	controls,
	canCheck,
	checkedIds,
	onCheck,
	onOpen,
	onAction,
	onDelete,
}: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [search, setSearch] = useState<ServicesSearch>({});
	const onSearchChange = (changes: Partial<ServicesSearch>) =>
		setSearch((prev) => ({ ...prev, ...changes }));

	const [sortKey = "name", direction] = search.sort?.split("-") ?? [];
	const sign = direction === "desc" ? -1 : 1;
	const term = search.q?.trim().toLowerCase() ?? "";
	const shown = services
		.filter(
			(service) =>
				(!search.status || (service.status ?? "idle") === search.status) &&
				(!search.type || service.type === search.type) &&
				(!search.server ||
					(service.serverName ?? LOCAL_SERVER) === search.server) &&
				[service.name, service.domain ?? "", kindOf(service) ?? ""].some(
					(value) => value.toLowerCase().includes(term),
				),
		)
		.sort((a, b) => sign * compareBy(sortKey, a, b));
	const shownChecked = shown.filter((s) => checkedIds.includes(s.id)).length;
	const checkAll = canCheck && (
		<Checkbox
			checked={
				shownChecked === shown.length
					? true
					: shownChecked > 0
						? "indeterminate"
						: false
			}
			onCheckedChange={(value) =>
				onCheck(
					shown.map((s) => s.id),
					value === true,
				)
			}
			id="select-all-services"
			aria-label="Select all"
		/>
	);
	const checkOf = (service: CanvasService) =>
		canCheck && (
			<Checkbox
				checked={checkedIds.includes(service.id)}
				onCheckedChange={(value) => onCheck([service.id], value === true)}
				aria-label={`Select ${service.name}`}
				className="z-10"
			/>
		);
	const menuOf = (service: CanvasService) => (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					variant="ghost"
					size="icon-sm"
					className="relative z-10 text-muted-foreground"
					aria-label={`Actions for ${service.name}`}
				>
					<MoreHorizontal className="size-4" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-44">
				{canDeploy && (
					<>
						<DropdownMenuItem onSelect={() => onAction(service, "deploy")}>
							Deploy
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={() => onAction(service, "start")}>
							Start
						</DropdownMenuItem>
					</>
				)}
				{permissions?.logs.read && (
					<DropdownMenuItem onSelect={() => onOpen(service.id, "logs")}>
						View logs
					</DropdownMenuItem>
				)}
				{permissions?.envVars.read && (
					<DropdownMenuItem onSelect={() => onOpen(service.id, "environment")}>
						Variables
					</DropdownMenuItem>
				)}
				<DropdownMenuItem onSelect={() => onOpen(service.id, "general")}>
					Open
				</DropdownMenuItem>
				{(canDeploy || onDelete) && <DropdownMenuSeparator />}
				{canDeploy && (
					<DropdownMenuItem
						className="text-destructive focus:text-destructive"
						onSelect={() => onAction(service, "stop")}
					>
						Stop
					</DropdownMenuItem>
				)}
				{onDelete && (
					<DropdownMenuItem
						className="text-destructive focus:text-destructive"
						onSelect={() => onDelete(service)}
					>
						Delete
					</DropdownMenuItem>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
	const types = new Set(services.map((s) => s.type));
	const servers = new Set(services.map((s) => s.serverName ?? LOCAL_SERVER));

	return (
		<>
			<div className="flex flex-wrap items-start gap-3">
				<div className="flex-[1_1_320px]">
					<ListFilters
						search={search}
						onSearchChange={onSearchChange}
						placeholder="Search services"
						filters={[
							{
								key: "status",
								label: "Status",
								all: "All statuses",
								options: STATUSES,
							},
							...(types.size > 1
								? [
										{
											key: "type" as const,
											label: "Type",
											all: "All types",
											options: SERVICE_TYPE_OPTIONS.filter(({ value }) =>
												types.has(value),
											),
										},
									]
								: []),
							...(servers.size > 1
								? [
										{
											key: "server" as const,
											label: "Server",
											all: "All servers",
											options: [...servers].map((name) => ({
												value: name,
												label: name,
											})),
										},
									]
								: []),
						]}
					/>
				</div>
				{layout === "grid" && (
					<div className="flex items-center justify-end gap-2 max-sm:w-full">
						{canCheck && shown.length > 1 && (
							<label
								htmlFor="select-all-services"
								className="mr-auto flex h-10 sm:mr-2 cursor-pointer items-center gap-2 whitespace-nowrap text-[13px] text-muted-foreground"
							>
								{checkAll}
								Select all
							</label>
						)}
						<Select
							value={
								GRID_SORTS.find(({ value }) => value === search.sort)?.value ??
								"name-asc"
							}
							onValueChange={(sort) => onSearchChange({ sort })}
						>
							<SelectTrigger aria-label="Sort services" className="w-32">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{GRID_SORTS.map(({ value, label }) => (
									<SelectItem key={value} value={value}>
										{label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
				)}
				<div className="max-lg:order-first max-lg:w-full max-lg:*:justify-between">
					{controls}
				</div>
			</div>
			{shown.length === 0 ? (
				<EmptyState
					icon={SearchX}
					title="No services match"
					action={
						<Button size="sm" variant="outline" onClick={() => setSearch({})}>
							Clear filters
						</Button>
					}
				/>
			) : layout === "grid" ? (
				<div className="grid grid-cols-[repeat(auto-fill,minmax(min(260px,100%),1fr))] gap-3.5">
					{shown.map((service) => (
						<article
							key={service.id}
							className={cn(
								"relative flex flex-col gap-4 rounded-lg border border-border p-4 transition-colors hover:bg-muted",
								(service.id === selectedId ||
									checkedIds.includes(service.id)) &&
									"border-muted-foreground/40 bg-muted",
							)}
						>
							<div className="flex items-start gap-3">
								<ServiceBadge service={service} />
								<div className="flex min-w-0 flex-1 flex-col gap-0.5">
									<button
										type="button"
										onClick={() => onOpen(service.id)}
										className="truncate text-left text-sm font-semibold after:absolute after:inset-0"
									>
										{service.name}
									</button>
									<span className="text-xs text-muted-foreground">
										{kindOf(service)}
									</span>
								</div>
								<div className="flex items-center gap-2">
									{checkOf(service)}
									{menuOf(service)}
								</div>
							</div>
							{service.domain && (
								<span className="flex items-center gap-1.5 text-xs text-muted-foreground">
									<GlobeIcon className="size-3 flex-none" />
									<span className="truncate">{service.domain}</span>
								</span>
							)}
							<span className="mt-auto text-xs text-muted-foreground">
								Created{" "}
								{formatDistanceToNow(new Date(service.createdAt), {
									addSuffix: true,
								})}
							</span>
							<div className="flex items-center justify-between gap-3 border-t border-border pt-3 text-xs">
								<ServiceStatus status={service.status} />
								<span className="truncate text-muted-foreground">
									{service.serverName ?? LOCAL_SERVER}
								</span>
							</div>
						</article>
					))}
				</div>
			) : (
				<div className="max-md:[&_:is(td,th)]:px-2.5 max-md:[&_:is(td,th):nth-child(n+3):not(:last-child)]:hidden">
					<ListTable
						columns={[
							...COLUMNS.map((column) => (
								<div key={column.column} className="flex items-center gap-3">
									{column.column === "name" && checkAll}
									<SortHeader
										{...column}
										sort={search.sort}
										onSortChange={(sort) => onSearchChange({ sort })}
									/>
								</div>
							)),
							<span key="actions" className="sr-only">
								Actions
							</span>,
						]}
					>
						{shown.map((service) => (
							<tr
								key={service.id}
								className={cn(
									LIST_ROW,
									"relative",
									(service.id === selectedId ||
										checkedIds.includes(service.id)) &&
										"bg-muted",
								)}
							>
								<td className={cn(LIST_TD, "max-w-0 w-2/5 max-md:w-full")}>
									<div className="flex items-center gap-3">
										{checkOf(service)}
										<ServiceBadge service={service} />
										<div className="flex min-w-0 flex-col gap-0.5">
											<button
												type="button"
												onClick={() => onOpen(service.id)}
												className="truncate text-left text-sm font-medium after:absolute after:inset-0"
											>
												{service.name}
											</button>
											<span className="truncate text-xs text-muted-foreground">
												{kindOf(service)}
											</span>
										</div>
									</div>
								</td>
								<td className={cn(LIST_TD, "whitespace-nowrap")}>
									<ServiceStatus status={service.status} />
								</td>
								<td
									className={cn(
										LIST_TD,
										"whitespace-nowrap text-muted-foreground",
									)}
								>
									{service.serverName ?? LOCAL_SERVER}
								</td>
								<td
									className={cn(
										LIST_TD,
										"whitespace-nowrap text-muted-foreground",
									)}
								>
									{formatDistanceToNow(new Date(service.createdAt), {
										addSuffix: true,
									})}
								</td>
								<td className={LIST_TD}>{menuOf(service)}</td>
							</tr>
						))}
					</ListTable>
				</div>
			)}
		</>
	);
};
