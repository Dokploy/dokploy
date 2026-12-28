import { Ban, Eye, GlobeIcon, Play, Rocket, Variable } from "lucide-react";
import { SERVICE_TYPE_OPTIONS } from "~/components/shared/service-type-icon";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuSeparator,
	ContextMenuTrigger,
} from "~/components/ui/context-menu";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { ServiceBadge } from "./service-badge";
import { ServiceStatus } from "./service-status";
import {
	type CanvasService,
	canvasDomainHref,
	canvasDomainLabel,
	previewCanvasDomains,
} from "./services";

interface Props {
	service: CanvasService;
	selected: boolean;
	canDeploy: boolean;
	onOpen: (tab?: string) => void;
	onAction: (action: "deploy" | "start" | "stop") => void;
}

export const ServiceNode = ({
	service,
	selected,
	canDeploy,
	onOpen,
	onAction,
}: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const kind = SERVICE_TYPE_OPTIONS.find(
		(o) => o.value === service.type,
	)?.label;
	const domains = service.domains ?? [];
	const visibleDomains = previewCanvasDomains(domains);

	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<div
					onClick={() => onOpen()}
					className={cn(
						"flex w-[220px] flex-col gap-3 border border-input bg-card p-3.5 text-left transition-[border-color,box-shadow] hover:border-muted-foreground/40 rounded-lg",
						selected &&
							"border-foreground shadow-[0_0_0_4px_color-mix(in_srgb,var(--foreground)_8%,transparent)] hover:border-foreground",
					)}
				>
					<button
						type="button"
						aria-pressed={selected}
						onClick={(e) => {
							e.stopPropagation();
							onOpen();
						}}
						className="flex flex-col gap-3 text-left"
					>
						<span className="flex items-center gap-2.5">
							<ServiceBadge service={service} />
							<span className="flex min-w-0 flex-col gap-0.5">
								<span className="truncate text-sm font-semibold">
									{service.name}
								</span>
								<span className="text-xs text-muted-foreground">{kind}</span>
							</span>
						</span>
						<ServiceStatus
							status={service.status}
							className="text-xs text-foreground/85"
						/>
					</button>
					{domains.length > 0 && (
						<div className="flex flex-col gap-1 border-t border-border pt-2.5 font-sans text-[11px] text-muted-foreground">
							{visibleDomains.map((domain) => {
								const label = canvasDomainLabel(domain);
								return (
									<a
										key={domain.domainId}
										href={canvasDomainHref(domain)}
										target="_blank"
										rel="noopener noreferrer"
										draggable={false}
										title={label}
										onClick={(e) => e.stopPropagation()}
										className={cn(
											"flex min-w-0 items-center gap-1.5 hover:text-foreground hover:underline",
											!domain.enabled && "opacity-50",
										)}
									>
										<GlobeIcon className="size-3 flex-none" />
										<span className="truncate">{label}</span>
									</a>
								);
							})}
							{domains.length > visibleDomains.length && (
								<button
									type="button"
									onClick={(e) => {
										e.stopPropagation();
										onOpen("domains");
									}}
									className="self-start text-left hover:text-foreground hover:underline"
								>
									Show all
								</button>
							)}
						</div>
					)}
				</div>
			</ContextMenuTrigger>
			<ContextMenuContent className="w-56">
				<ContextMenuLabel className="app-label">
					{service.name}
				</ContextMenuLabel>
				<ContextMenuSeparator />
				{canDeploy && (
					<ContextMenuItem onSelect={() => onAction("deploy")}>
						<Rocket className="text-muted-foreground" />
						Deploy
					</ContextMenuItem>
				)}
				{canDeploy && (
					<ContextMenuItem onSelect={() => onAction("start")}>
						<Play className="text-muted-foreground" />
						Start
					</ContextMenuItem>
				)}
				{permissions?.logs.read && (
					<ContextMenuItem onSelect={() => onOpen("logs")}>
						<Eye className="text-muted-foreground" />
						View logs
					</ContextMenuItem>
				)}
				{permissions?.envVars.read && (
					<ContextMenuItem onSelect={() => onOpen("environment")}>
						<Variable className="text-muted-foreground" />
						Variables
					</ContextMenuItem>
				)}
				<ContextMenuItem onSelect={() => onOpen("general")}>
					<Eye className="text-muted-foreground" />
					Open expanded
				</ContextMenuItem>
				{canDeploy && (
					<>
						<ContextMenuSeparator />
						<ContextMenuItem
							variant="destructive"
							onSelect={() => onAction("stop")}
						>
							<Ban />
							Stop
						</ContextMenuItem>
					</>
				)}
			</ContextMenuContent>
		</ContextMenu>
	);
};
