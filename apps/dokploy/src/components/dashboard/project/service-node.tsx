import {
	FileIcon,
	FolderIcon,
	HardDrive,
	Loader,
	ServerIcon,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { SERVICE_TYPE_OPTIONS } from "~/components/shared/service-type-icon";
import { ContextMenu, ContextMenuTrigger } from "~/components/ui/context-menu";
import { EASE_OUT } from "~/lib/motion";
import { cn } from "~/lib/utils";
import {
	cardHeight,
	NODE_HEIGHT,
	NODE_WIDTH,
	SHELF_HEIGHT,
	type Side,
} from "./canvas-layout";
import { ServiceIcon } from "./service-badge";
import { ServiceContextMenu } from "./service-context-menu";
import { getServiceState } from "./service-status";
import type { CanvasService } from "./services";
import type { NodeAction } from "./use-node-actions";

// Hidden behind the card, so its rounded corners never show a gap.
const SHELF_OVERLAP = 16;

const VOLUME_ICONS = { volume: HardDrive, bind: FolderIcon, file: FileIcon };

interface Props {
	service: CanvasService;
	selected: boolean;
	canDeploy: boolean;
	/** Names of the services this one connects to. */
	uses: string[];
	/** Where lines attach, as "side:position" separated by spaces. */
	ports: string;
	onOpen: (tab?: string) => void;
	onAction: (action: NodeAction) => void;
}

export const ServiceNode = ({
	service,
	selected,
	canDeploy,
	uses,
	ports,
	onOpen,
	onAction,
}: Props) => {
	const kind = SERVICE_TYPE_OPTIONS.find(
		(o) => o.value === service.type,
	)?.label;

	const state = getServiceState(service.status);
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
						height: cardHeight(!!volume),
					}}
					className={cn("relative isolate", state.color)}
				>
					<button
						type="button"
						aria-pressed={selected}
						data-busy={state.busy}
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
								{state.busy ? (
									<Loader className="size-3.5 animate-spin motion-reduce:animate-none" />
								) : (
									<span className="size-2 rounded-full bg-current" />
								)}
							</span>
							<span className="flex-none font-medium text-(--state) transition-colors duration-500">
								{service.status === "running" && service.buildStartedAt ? (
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
					{ports
						.split(" ")
						.filter(Boolean)
						.map((port) => (
							<Handle key={port} port={port} />
						))}
				</motion.div>
			</ContextMenuTrigger>
			<ServiceContextMenu
				name={service.name}
				canDeploy={canDeploy}
				onOpen={onOpen}
				onAction={onAction}
			/>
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

const HANDLE_POSITION: Record<Side, string> = {
	left: "-left-[5px] -translate-y-1/2",
	right: "-right-[5px] -translate-y-1/2",
	top: "-top-[5px] -translate-x-1/2",
	bottom: "-bottom-[5px] -translate-x-1/2",
};

const Handle = ({ port }: { port: string }) => {
	const [side, at] = port.split(":") as [Side, string];
	return (
		<span
			aria-hidden
			style={{
				[side === "left" || side === "right" ? "top" : "left"]: Number(at),
			}}
			className={cn(
				"pointer-events-none absolute size-2.5 rounded-full border-2 border-card bg-muted-foreground",
				HANDLE_POSITION[side],
			)}
		/>
	);
};
