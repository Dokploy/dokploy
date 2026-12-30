import { ArrowUpDown, Boxes, Loader2, PlusIcon, Search } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { EmptyState } from "~/components/shared/list-states";
import { SectionFrame } from "~/components/shared/section-card";
import { SERVICE_TYPE_OPTIONS } from "~/components/shared/service-type-icon";
import { Button } from "~/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { BulkActions } from "./bulk-actions";
import { CreateServiceDialog } from "./create-service-dialog";
import { ServiceCard } from "./service-card";
import {
	SELECTED_NODE_CLASS,
	SelectAll,
	ServiceCheckbox,
	toggleId,
} from "./service-selection";
import type { CanvasService } from "./services";
import { useNodeActions } from "./use-node-actions";

const LOCAL_SERVER = "dokploy-server";
const SORT_KEY = "servicesSort";

const compareServices = (
	a: CanvasService,
	b: CanvasService,
	field?: string,
) => {
	if (field === "name") return a.name.localeCompare(b.name);
	if (field === "type") return a.type.localeCompare(b.type);
	return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
};

interface Props {
	services: CanvasService[];
	environmentId: string;
	projectName?: string;
	loading?: boolean;
	/** The bar above the grid on phones, which has room for the actions. */
	phoneBar?: HTMLElement | null;
	onOpen: (serviceId: string, tab?: string) => void;
}

export const ServicesGrid = ({
	services,
	environmentId,
	projectName,
	loading,
	phoneBar,
	onOpen,
}: Props) => {
	const { canDeploy, canSelect, act, dialog } = useNodeActions(environmentId);
	const [creating, setCreating] = useState(false);
	const [query, setQuery] = useState("");
	const [type, setType] = useState("all");
	const [serverId, setServerId] = useState("all");
	const [selectedIds, setSelectedIds] = useState<string[]>([]);
	const [sort, setSort] = useState(
		() =>
			(typeof window !== "undefined" && localStorage.getItem(SORT_KEY)) ||
			"lastDeploy-desc",
	);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [sortField, sortDirection] = sort.split("-");
	const { data: lastDeployments } = api.deployment.lastByEnvironment.useQuery(
		{ environmentId },
		{
			enabled: sortField === "lastDeploy" && !!permissions?.deployment.read,
			refetchInterval: 5000,
		},
	);

	if (loading) {
		return (
			<div className="flex flex-1 items-center justify-center">
				<Loader2 className="size-4 animate-spin text-muted-foreground/70" />
			</div>
		);
	}

	const q = query.trim().toLowerCase();
	const types = SERVICE_TYPE_OPTIONS.filter((option) =>
		services.some((s) => s.type === option.value),
	);
	const servers = new Map(
		services.flatMap((s) =>
			s.serverId ? [[s.serverId, s.serverName ?? s.serverId] as const] : [],
		),
	);
	const visible = services.filter(
		(s) =>
			(type === "all" || s.type === type) &&
			(serverId === "all" || (s.serverId ?? LOCAL_SERVER) === serverId) &&
			(!q ||
				s.name.toLowerCase().includes(q) ||
				s.domain?.toLowerCase().includes(q)),
	);

	const lastDeployedAt = new Map(
		lastDeployments?.map((d) => [d.serviceId, d.createdAt ?? ""]),
	);
	visible.sort((a, b) => {
		if (sortField === "lastDeploy") {
			return (
				(lastDeployedAt.get(b.id) ?? "").localeCompare(
					lastDeployedAt.get(a.id) ?? "",
				) || compareServices(b, a)
			);
		}
		return sortDirection === "asc"
			? compareServices(a, b, sortField)
			: compareServices(b, a, sortField);
	});

	const selected = canSelect
		? visible.filter((s) => selectedIds.includes(s.id))
		: [];

	const actions = (
		<div className="ml-auto flex items-center gap-4">
			{canSelect && visible.length > 0 && (
				<SelectAll
					services={visible}
					selectedCount={selected.length}
					onChange={setSelectedIds}
				/>
			)}
			{permissions?.service.create && (
				<Button size="sm" onClick={() => setCreating(true)}>
					<PlusIcon />
					Create
				</Button>
			)}
		</div>
	);

	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
			<SectionFrame>
				<div className="flex flex-1 flex-col p-4 sm:p-6">
					<div className="flex flex-wrap items-center gap-2.5 pb-5">
						<label className="app-field flex h-9 w-full items-center sm:w-auto sm:min-w-48 sm:max-w-xs sm:flex-1 gap-2.5 border px-3">
							<Search className="size-3.5 flex-none text-muted-foreground/70" />
							<input
								type="search"
								aria-label="Filter services"
								placeholder="Filter services…"
								value={query}
								onChange={(e) => setQuery(e.target.value)}
								className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70"
							/>
						</label>
						<Select value={type} onValueChange={setType}>
							<SelectTrigger
								aria-label="Service type"
								className="w-40 max-sm:w-auto max-sm:min-w-[calc(50%-5px)] max-sm:flex-1 data-[size=default]:h-9"
							>
								<span className="truncate">
									<SelectValue />
								</span>
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">All types</SelectItem>
								{types.map((option) => (
									<SelectItem key={option.value} value={option.value}>
										{option.label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						{(servers.size > 0 || serverId !== "all") && (
							<Select value={serverId} onValueChange={setServerId}>
								<SelectTrigger
									size="sm"
									aria-label="Server"
									className="w-44 max-sm:w-auto max-sm:min-w-[calc(50%-5px)] max-sm:flex-1"
								>
									<span className="truncate">
										<SelectValue />
									</span>
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="all">All servers</SelectItem>
									{services.some((s) => !s.serverId) && (
										<SelectItem value={LOCAL_SERVER}>Dokploy server</SelectItem>
									)}
									{[...servers].map(([id, name]) => (
										<SelectItem key={id} value={id}>
											{name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						)}
						<Select
							value={sort}
							onValueChange={(next) => {
								setSort(next);
								localStorage.setItem(SORT_KEY, next);
							}}
						>
							<SelectTrigger
								size="sm"
								aria-label="Sort services"
								className="w-48 max-sm:w-auto max-sm:min-w-[calc(50%-5px)] max-sm:flex-1"
							>
								<ArrowUpDown className="size-3.5 text-muted-foreground" />
								<span className="flex-1 truncate text-left">
									<SelectValue />
								</span>
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="lastDeploy-desc">Recent</SelectItem>
								<SelectItem value="createdAt-desc">Newest first</SelectItem>
								<SelectItem value="createdAt-asc">Oldest first</SelectItem>
								<SelectItem value="name-asc">Name (A-Z)</SelectItem>
								<SelectItem value="name-desc">Name (Z-A)</SelectItem>
								<SelectItem value="type-asc">Type (A-Z)</SelectItem>
								<SelectItem value="type-desc">Type (Z-A)</SelectItem>
							</SelectContent>
						</Select>
						{selected.length > 0 && (
							<BulkActions
								services={selected}
								environmentId={environmentId}
								onDone={setSelectedIds}
							/>
						)}
						<div className="contents max-sm:hidden">{actions}</div>
					</div>
					{services.length === 0 ? (
						<EmptyState
							icon={Boxes}
							className="flex-1 justify-center"
							title="No services yet"
							description={
								permissions?.service.create
									? "Create an application, a database or a compose stack."
									: "Ask an admin to create a service in this environment."
							}
						/>
					) : visible.length === 0 ? (
						<p className="py-16 text-center text-sm text-muted-foreground">
							No services match.
						</p>
					) : (
						<div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
							{visible.map((service) => {
								const isSelected = selectedIds.includes(service.id);
								return (
									<div
										key={service.id}
										className="group/card relative flex min-w-0"
									>
										<ServiceCard
											service={service}
											canDeploy={canDeploy}
											className={cn(
												"min-h-[140px] w-full rounded-xl border-border bg-card p-5 transition-colors hover:border-border hover:bg-(--card-hover)",
												isSelected && SELECTED_NODE_CLASS,
											)}
											onOpen={(tab) => onOpen(service.id, tab)}
											onAction={(action) => act(service, action)}
										/>
										{canSelect && (
											<ServiceCheckbox
												name={service.name}
												selected={isSelected}
												onToggle={() =>
													setSelectedIds((ids) => toggleId(ids, service.id))
												}
											/>
										)}
									</div>
								);
							})}
						</div>
					)}
				</div>
			</SectionFrame>
			{phoneBar && createPortal(actions, phoneBar)}
			{permissions?.service.create && (
				<CreateServiceDialog
					environmentId={environmentId}
					projectName={projectName}
					open={creating}
					onOpenChange={setCreating}
				/>
			)}
			{dialog}
		</div>
	);
};
