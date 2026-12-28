import {
	Ban,
	Eye,
	FileIcon,
	FolderIcon,
	HardDrive,
	Loader,
	Play,
	Rocket,
	ServerIcon,
	Variable,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { SERVICE_TYPE_OPTIONS } from "~/components/shared/service-type-icon";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuSeparator,
	ContextMenuTrigger,
} from "~/components/ui/context-menu";
import { EASE_OUT } from "~/lib/motion";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { NODE_HEIGHT, NODE_WIDTH, SHELF_HEIGHT } from "./canvas-layout";
import { ServiceIcon } from "./service-badge";
import { getServiceState } from "./service-status";
import type { CanvasService } from "./services";

// Hidden behind the card, so its rounded corners never show a gap.
const SHELF_OVERLAP = 16;

const VOLUME_ICONS = { volume: HardDrive, bind: FolderIcon, file: FileIcon };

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

	const state = getServiceState(service.status);
	const deploying = service.status === "running";
	const volume = service.volumes[0];
	const VolumeIcon = VOLUME_ICONS[volume?.type ?? "volume"];

	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<motion.div
					initial={{ opacity: 0, scale: 0.94 }}
					animate={{ opacity: 1, scale: 1 }}
					transition={{ duration: 0.4, ease: EASE_OUT }}
					style={{
						width: NODE_WIDTH,
						height: NODE_HEIGHT + (volume ? SHELF_HEIGHT : 0),
					}}
					className={cn("relative isolate", state.color)}
				>
					<button
						type="button"
						aria-pressed={selected}
						data-deploying={deploying || undefined}
						onClick={() => onOpen()}
						style={{ height: NODE_HEIGHT }}
						className="app-node relative flex w-full flex-col justify-between rounded-xl px-4 py-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
					>
						<span className="flex w-full items-center gap-3">
							<ServiceIcon service={service} className="size-6 flex-none" />
							<span className="flex min-w-0 flex-col">
								<span className="truncate text-sm font-semibold">
									{service.name}
								</span>
								<span className="truncate text-xs text-muted-foreground">
									{service.domain ?? kind}
								</span>
							</span>
						</span>
						<span className="flex w-full items-center gap-3 text-xs">
							<span className="flex w-6 flex-none justify-center text-(--state)">
								{deploying ? (
									<Loader className="size-3.5 animate-spin motion-reduce:animate-none" />
								) : (
									<span className="size-[7px] rounded-full bg-current ring-4 ring-(--state)/15" />
								)}
							</span>
							<span className="flex-none font-medium text-(--state) transition-colors duration-500">
								{deploying && service.buildStartedAt ? (
									<BuildTime startedAt={service.buildStartedAt} />
								) : (
									state.label
								)}
							</span>
							{service.serverName && (
								<span className="ml-auto flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
									<ServerIcon className="size-3 flex-none" />
									<span className="truncate">{service.serverName}</span>
								</span>
							)}
							{uses.length > 0 && (
								<span className="sr-only">, uses {uses.join(", ")}</span>
							)}
						</span>
						{hasInput && <Handle side="left" />}
						{uses.length > 0 && <Handle side="right" />}
					</button>
					<AnimatePresence initial={false}>
						{volume && (
							<motion.button
								key="volumes"
								type="button"
								title={service.volumes
									.map((v) => `${v.name} → ${v.mountPath}`)
									.join("\n")}
								onClick={() => onOpen("volumes")}
								initial={{ y: -SHELF_HEIGHT, opacity: 0 }}
								animate={{ y: 0, opacity: 1 }}
								exit={{ y: -SHELF_HEIGHT, opacity: 0 }}
								transition={{ duration: 0.35, ease: EASE_OUT }}
								style={{ height: SHELF_HEIGHT + SHELF_OVERLAP }}
								className="app-node absolute inset-x-0 bottom-0 -z-10 flex items-end rounded-b-xl text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
							>
								<span
									style={{ height: SHELF_HEIGHT }}
									className="flex w-full items-center gap-3 px-4"
								>
									<span className="flex w-6 flex-none justify-center">
										<VolumeIcon className="size-3.5" />
									</span>
									<span className="truncate">{volume.name}</span>
									{service.volumes.length > 1 && (
										<span className="ml-auto flex-none text-[11px]">
											+{service.volumes.length - 1}
										</span>
									)}
								</span>
							</motion.button>
						)}
					</AnimatePresence>
				</motion.div>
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

const BuildTime = ({ startedAt }: { startedAt: string }) => {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	// The server's clock can be ahead of this one.
	const seconds = Math.max(
		0,
		Math.floor((now - new Date(startedAt).getTime()) / 1000),
	);
	const pad = (value: number) => String(value).padStart(2, "0");
	return (
		<span className="tabular-nums">
			Building ({pad(Math.floor(seconds / 60))}:{pad(seconds % 60)})
		</span>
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
