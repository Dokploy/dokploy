import { GlobeIcon } from "lucide-react";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuSeparator,
	ContextMenuShortcut,
	ContextMenuTrigger,
} from "~/components/ui/context-menu";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { ServiceBadge } from "./service-badge";
import { ServiceStatus } from "./service-status";
import { type CanvasService, serviceKind } from "./services";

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
	const { data: applicationDomains } = api.domain.byApplicationId.useQuery(
		{ applicationId: service.id },
		{ enabled: canReadDomains && service.type === "application" },
	);
	const { data: composeDomains } = api.domain.byComposeId.useQuery(
		{ composeId: service.id },
		{ enabled: canReadDomains && service.type === "compose" },
	);
	const domain = (applicationDomains ?? composeDomains)?.[0]?.host;

	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<button
					type="button"
					aria-pressed={selected}
					onClick={() => onOpen()}
					className={cn(
						"flex w-[220px] flex-col border border-white/12 bg-v2-surface p-3.5 text-left text-v2-text transition-[opacity,border-color,box-shadow] hover:border-white/30",
						selected &&
							"border-v2-text shadow-[0_0_0_4px_rgba(255,255,255,0.07)]",
						dimmed && "opacity-30",
					)}
				>
					<span className="flex items-center gap-2.5">
						<ServiceBadge service={service} />
						<span className="flex min-w-0 flex-col">
							<span className="truncate text-sm font-semibold">
								{service.name}
							</span>
							<span className="truncate text-xs text-v2-muted">
								{serviceKind(service.type)}
							</span>
						</span>
					</span>
					<ServiceStatus
						status={service.status}
						className="mt-3 text-xs text-v2-muted"
					/>
					{domain && (
						<span className="mt-3 flex items-center gap-1.5 border-t border-dashed border-v2-border pt-2.5 font-mono-v2 text-[11px] text-v2-muted">
							<GlobeIcon className="size-3 flex-none" />
							<span className="truncate">{domain}</span>
						</span>
					)}
				</button>
			</ContextMenuTrigger>
			<ContextMenuContent className="w-56">
				<ContextMenuLabel className="v2-label">{service.name}</ContextMenuLabel>
				{canDeploy && (
					<>
						<ContextMenuItem onSelect={() => onAction("deploy")}>
							Deploy
						</ContextMenuItem>
						<ContextMenuItem onSelect={() => onAction("start")}>
							Start
						</ContextMenuItem>
					</>
				)}
				<ContextMenuItem onSelect={() => onOpen("logs")}>
					View logs
				</ContextMenuItem>
				<ContextMenuItem onSelect={() => onOpen("environment")}>
					Environment
				</ContextMenuItem>
				<ContextMenuItem onSelect={() => onOpen("general")}>
					All settings
					<ContextMenuShortcut>→</ContextMenuShortcut>
				</ContextMenuItem>
				{canDeploy && (
					<>
						<ContextMenuSeparator />
						<ContextMenuItem
							variant="destructive"
							onSelect={() => onAction("stop")}
						>
							Stop
						</ContextMenuItem>
					</>
				)}
			</ContextMenuContent>
		</ContextMenu>
	);
};
