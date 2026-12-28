import { format, formatDistanceToNow } from "date-fns";
import {
	Ban,
	Eye,
	GlobeIcon,
	Play,
	Rocket,
	ServerIcon,
	Trash2,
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
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { ServiceIcon } from "./service-badge";
import { ServiceStatusDot } from "./service-status";
import type { CanvasService } from "./services";
import type { NodeAction } from "./use-node-actions";

interface Props {
	service: CanvasService;
	className?: string;
	canDeploy: boolean;
	onOpen: (tab?: string) => void;
	onAction: (action: NodeAction) => void;
}

export const ServiceCard = ({
	service,
	className,
	canDeploy,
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
					onClick={() => onOpen()}
					className={cn(
						"relative flex w-[220px] flex-col items-start gap-3 border border-input bg-card p-3.5 text-left transition-[border-color,box-shadow] hover:border-muted-foreground/40 rounded-lg",
						className,
					)}
				>
					<span className="flex max-w-full items-center gap-2.5 max-lg:pr-5">
						<ServiceIcon
							service={service}
							className="size-5.5 flex-none stroke-[1.5] text-muted-foreground"
						/>
						<span className="flex min-w-0 flex-col gap-0.5">
							<span className="truncate text-sm font-semibold">
								{service.name}
							</span>
							<span className="flex items-center gap-1.5 text-xs text-muted-foreground">
								<span className="flex-none">{kind}</span>
								{service.serverName && (
									<>
										<span aria-hidden>·</span>
										<ServerIcon aria-hidden className="size-3 flex-none" />
										<span title={service.serverName} className="truncate">
											{service.serverName}
										</span>
									</>
								)}
							</span>
						</span>
					</span>
					{service.domain && (
						<span className="flex max-w-full items-center gap-1.5 font-sans text-[12px] text-muted-foreground">
							<GlobeIcon className="size-3 flex-none" />
							<span className="truncate">{service.domain}</span>
						</span>
					)}
					<TooltipProvider delayDuration={0}>
						<ServiceStatusDot
							status={service.status}
							className="absolute top-4 right-4 lg:-top-1 lg:-right-1"
						/>
						<Tooltip>
							<TooltipTrigger asChild>
								<span className="mt-auto max-w-full truncate text-xs text-muted-foreground">
									Created{" "}
									{formatDistanceToNow(new Date(service.createdAt), {
										addSuffix: true,
									})}
								</span>
							</TooltipTrigger>
							<TooltipContent>
								{format(new Date(service.createdAt), "PPpp")}
							</TooltipContent>
						</Tooltip>
					</TooltipProvider>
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
					Open
				</ContextMenuItem>
				{(canDeploy || permissions?.service.delete) && <ContextMenuSeparator />}
				{canDeploy && (
					<ContextMenuItem
						variant="destructive"
						onSelect={() => onAction("stop")}
					>
						<Ban />
						Stop
					</ContextMenuItem>
				)}
				{permissions?.service.delete && (
					<ContextMenuItem
						variant="destructive"
						onSelect={() => onAction("delete")}
					>
						<Trash2 />
						Delete
					</ContextMenuItem>
				)}
			</ContextMenuContent>
		</ContextMenu>
	);
};
