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
import type { CanvasService } from "./services";

interface Props {
	service: CanvasService;
	selected: boolean;
	dimmed: boolean;
	canDeploy: boolean;
	onOpen: (tab?: string) => void;
	onAction: (action: "deploy" | "start" | "stop") => void;
}

export const ServiceNode = ({
	service,
	selected,
	dimmed,
	canDeploy,
	onOpen,
	onAction,
}: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canReadDomains = !!permissions?.domain.read;
	const { data: appDomains } = api.domain.byApplicationId.useQuery(
		{ applicationId: service.id },
		{ enabled: canReadDomains && service.type === "application" },
	);
	const { data: composeDomains } = api.domain.byComposeId.useQuery(
		{ composeId: service.id },
		{ enabled: canReadDomains && service.type === "compose" },
	);
	const domain = (appDomains ?? composeDomains)?.[0]?.host;
	const kind = SERVICE_TYPE_OPTIONS.find(
		(o) => o.value === service.type,
	)?.label;

	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<button
					type="button"
					aria-pressed={selected}
					onClick={() => onOpen()}
					className={cn(
						"flex w-[220px] flex-col gap-3 border border-input bg-card p-3.5 text-left transition-[opacity,border-color,box-shadow] hover:border-muted-foreground/40 rounded-lg",
						selected &&
							"border-foreground shadow-[0_0_0_4px_color-mix(in_srgb,var(--foreground)_8%,transparent)] hover:border-foreground",
						dimmed && "opacity-40",
					)}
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
					{domain && (
						<span className="flex items-center gap-1.5 truncate border-t border-border pt-2.5 font-sans text-[11px] text-muted-foreground">
							<GlobeIcon className="size-3 flex-none" />
							<span className="truncate">{domain}</span>
						</span>
					)}
				</button>
			</ContextMenuTrigger>
			<ContextMenuContent className="w-56">
				<ContextMenuLabel className="v2-label">{service.name}</ContextMenuLabel>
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
