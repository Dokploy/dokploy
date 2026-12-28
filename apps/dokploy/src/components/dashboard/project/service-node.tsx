import {
	Ban,
	Eye,
	GlobeIcon,
	Play,
	Rocket,
	ServerIcon,
	Variable,
} from "lucide-react";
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
import { NODE_HEIGHT, NODE_WIDTH } from "./canvas-layout";
import { ServiceBadge } from "./service-badge";
import { ServiceStatus } from "./service-status";
import type { CanvasService } from "./services";

interface Props {
	service: CanvasService;
	selected: boolean;
	canDeploy: boolean;
	/** Names of the services this one connects to. */
	uses: string[];
	hasInput: boolean;
	onOpen: (tab?: string) => void;
	onAction: (action: "deploy" | "start" | "stop") => void;
}

export const ServiceNode = ({
	service,
	selected,
	canDeploy,
	uses,
	hasInput,
	onOpen,
	onAction,
}: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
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
					style={{ width: NODE_WIDTH, height: NODE_HEIGHT }}
					className={cn(
						"flex flex-col rounded-xl border border-input bg-card text-left shadow-sm outline-none transition-[border-color,box-shadow] hover:border-muted-foreground/50 focus-visible:ring-2 focus-visible:ring-ring",
						selected &&
							"border-foreground shadow-[0_0_0_4px_color-mix(in_srgb,var(--foreground)_8%,transparent)] hover:border-foreground",
					)}
				>
					<span className="flex w-full flex-none items-center gap-2.5 rounded-t-[inherit] border-b border-border bg-muted/60 px-3.5 py-2.5">
						<ServiceBadge service={service} />
						<span className="flex min-w-0 flex-col">
							<span className="truncate text-sm font-semibold">
								{service.name}
							</span>
							<span className="text-xs text-muted-foreground">{kind}</span>
						</span>
					</span>
					<span className="flex w-full flex-1 items-center px-3.5">
						<ServiceStatus
							status={service.status}
							className="text-xs text-foreground/85"
						/>
						{uses.length > 0 && (
							<span className="sr-only">, uses {uses.join(", ")}</span>
						)}
					</span>
					<span className="flex h-8 w-full flex-none items-center gap-1.5 rounded-b-[inherit] border-t border-border bg-muted/60 px-3.5 text-[11px] text-muted-foreground">
						{service.domain ? (
							<GlobeIcon className="size-3 flex-none" />
						) : (
							<ServerIcon className="size-3 flex-none" />
						)}
						<span className="truncate">
							{service.domain ?? service.serverName ?? "Dokploy Server"}
						</span>
					</span>
					{hasInput && <Handle side="left" />}
					{uses.length > 0 && <Handle side="right" />}
				</button>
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

const Handle = ({ side }: { side: "left" | "right" }) => (
	<span
		aria-hidden
		className={cn(
			"absolute top-1/2 size-2.5 -translate-y-1/2 rounded-full border-2 border-card bg-muted-foreground",
			side === "left" ? "-left-[5px]" : "-right-[5px]",
		)}
	/>
);
