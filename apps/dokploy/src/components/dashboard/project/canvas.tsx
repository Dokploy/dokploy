import {
	Loader2,
	Maximize2Icon,
	MinusIcon,
	NetworkIcon,
	PlusIcon,
	SplineIcon,
	Undo2Icon,
} from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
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
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";
import {
	CanvasConnections,
	type ServiceReplicas,
	useConnections,
	useReplicas,
} from "./canvas-connections";
import {
	arrangeByConnections,
	gridPositions,
	NODE_HEIGHT,
	NODE_WIDTH,
	type Point,
	STACK_OFFSET,
} from "./canvas-layout";
import { CreateServiceMenu } from "./create-service-menu";
import { EmptyCanvas } from "./empty-canvas";
import { ServiceDependents } from "./service-dependents";
import { ServiceNode } from "./service-node";
import type { CanvasService } from "./services";

interface Props {
	services: CanvasService[];
	selectedId?: string;
	environmentId: string;
	environmentName?: string;
	projectName?: string;
	loading?: boolean;
	onOpen: (serviceId: string | undefined, tab?: string) => void;
}

const COLUMNS = 4;
const INITIAL_VIEW = { x: 48, y: 80, zoom: 1 };
const CONNECTIONS_KEY = "project-canvas-connections";

const clampZoom = (zoom: number) => Math.min(2, Math.max(0.4, zoom));

type CanvasNodeHandlers = {
	startDrag: (e: React.PointerEvent, id: string, origin: Point) => void;
	clickCapture: (e: React.MouseEvent) => void;
	open: (service: CanvasService, tab?: string) => void;
	action: (service: CanvasService, action: "deploy" | "start" | "stop") => void;
	hover: (id: string | undefined) => void;
};

const CanvasNode = memo(
	({
		service,
		replicas,
		x,
		y,
		dimmed,
		selected,
		canDeploy,
		handlers,
	}: {
		service: CanvasService;
		replicas?: ServiceReplicas;
		x: number;
		y: number;
		dimmed: boolean;
		selected: boolean;
		canDeploy: boolean;
		handlers: { current: CanvasNodeHandlers };
	}) => (
		// Radix modal menus set pointer-events: none on body; without opting out here, a tap on a drawer menu falls through to the node below.
		<div
			data-node-id={service.id}
			className={cn(
				"pointer-events-auto absolute cursor-default transition-opacity duration-150 motion-reduce:transition-none [body[style*=pointer-events]_&]:pointer-events-none",
				dimmed && "opacity-40",
			)}
			style={{ left: x, top: y }}
			onPointerDown={(e) => {
				e.stopPropagation();
				handlers.current.startDrag(e, service.id, { x, y });
			}}
			onClickCapture={(e) => handlers.current.clickCapture(e)}
			onPointerEnter={() => handlers.current.hover(service.id)}
			onPointerLeave={() => handlers.current.hover(undefined)}
			onFocus={() => handlers.current.hover(service.id)}
			onBlur={() => handlers.current.hover(undefined)}
		>
			{replicas && (
				<span
					aria-hidden
					className="absolute inset-0 rounded-lg border border-input bg-card"
					style={{ translate: `${STACK_OFFSET}px -${STACK_OFFSET}px` }}
				/>
			)}
			<ServiceNode
				service={service}
				replicas={replicas}
				selected={selected}
				canDeploy={canDeploy}
				onOpen={(tab) => handlers.current.open(service, tab)}
				onAction={(action) => handlers.current.action(service, action)}
			/>
		</div>
	),
);

export const Canvas = ({
	services,
	selectedId,
	environmentId,
	environmentName,
	projectName,
	loading,
	onOpen,
}: Props) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { runServiceAction } = useServiceActions();
	const canDeploy = !!permissions?.deployment.create;

	const storageKey = `project-canvas:${environmentId}`;
	const viewportRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{ id?: string; moved: boolean } | null>(null);
	const pinching = useRef(false);
	const columns = Math.min(
		COLUMNS,
		Math.max(1, Math.floor((window.innerWidth - INITIAL_VIEW.x) / 260)),
	);
	const [view, setView] = useState(INITIAL_VIEW);
	const [positions, setPositions] = useState<Record<string, Point>>({});
	const [panning, setPanning] = useState(false);
	const [showConnections, setShowConnections] = useState(
		() => localStorage.getItem(CONNECTIONS_KEY) !== "hidden",
	);
	const [hoveredId, setHoveredId] = useState<string>();
	const [heights, setHeights] = useState<Record<string, number>>({});
	const [beforeArrange, setBeforeArrange] = useState<Record<
		string,
		Point
	> | null>(null);
	const connections = useConnections(environmentId);
	const replicas = useReplicas(environmentId);
	const [confirm, setConfirm] = useState<{
		service: CanvasService;
		action: "deploy" | "stop";
	} | null>(null);

	useEffect(() => {
		setPositions(JSON.parse(localStorage.getItem(storageKey) ?? "{}"));
		setView(INITIAL_VIEW);
		setBeforeArrange(null);
	}, [storageKey]);

	// Cards grow with a domain or replicas, and the lines have to meet their edges.
	useLayoutEffect(() => {
		const nodes =
			viewportRef.current?.querySelectorAll<HTMLElement>("[data-node-id]");
		const next = Object.fromEntries(
			Array.from(nodes ?? [], (n) => [n.dataset.nodeId ?? "", n.offsetHeight]),
		);
		setHeights((current) =>
			Object.keys(next).length === Object.keys(current).length &&
			Object.entries(next).every(([id, height]) => current[id] === height)
				? current
				: next,
		);
	}, [services, replicas]);

	useEffect(() => {
		const viewport = viewportRef.current;
		if (!viewport) return;
		// React registers wheel listeners as passive, so preventDefault needs a native one.
		const onWheel = (e: WheelEvent) => {
			e.preventDefault();
			if (e.ctrlKey || e.metaKey) {
				const rect = viewport.getBoundingClientRect();
				const px = e.clientX - rect.left;
				const py = e.clientY - rect.top;
				setView((v) => {
					const zoom = clampZoom(v.zoom * Math.exp(-e.deltaY * 0.01));
					const ratio = zoom / v.zoom;
					return {
						zoom,
						x: px - (px - v.x) * ratio,
						y: py - (py - v.y) * ratio,
					};
				});
			} else {
				setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
			}
		};
		let pinch: { distance: number; x: number; y: number } | null = null;
		const measure = (e: TouchEvent) => {
			const a = e.touches[0];
			const b = e.touches[1];
			if (e.touches.length !== 2 || !a || !b) return null;
			const rect = viewport.getBoundingClientRect();
			return {
				distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
				x: (a.clientX + b.clientX) / 2 - rect.left,
				y: (a.clientY + b.clientY) / 2 - rect.top,
			};
		};
		const onTouchStart = (e: TouchEvent) => {
			pinch = measure(e);
			if (pinch) pinching.current = true;
		};
		const onTouchMove = (e: TouchEvent) => {
			const prev = pinch;
			const next = measure(e);
			if (!prev || !next) return;
			e.preventDefault();
			pinch = next;
			setView((v) => {
				const zoom = clampZoom(v.zoom * (next.distance / prev.distance));
				const ratio = zoom / v.zoom;
				return {
					zoom,
					x: next.x - (prev.x - v.x) * ratio,
					y: next.y - (prev.y - v.y) * ratio,
				};
			});
		};
		const onTouchEnd = (e: TouchEvent) => {
			if (e.touches.length < 2) pinch = null;
			if (e.touches.length === 0) pinching.current = false;
		};
		viewport.addEventListener("wheel", onWheel, { passive: false });
		viewport.addEventListener("touchstart", onTouchStart);
		viewport.addEventListener("touchmove", onTouchMove, { passive: false });
		viewport.addEventListener("touchend", onTouchEnd);
		viewport.addEventListener("touchcancel", onTouchEnd);
		return () => {
			viewport.removeEventListener("wheel", onWheel);
			viewport.removeEventListener("touchstart", onTouchStart);
			viewport.removeEventListener("touchmove", onTouchMove);
			viewport.removeEventListener("touchend", onTouchEnd);
			viewport.removeEventListener("touchcancel", onTouchEnd);
		};
	}, [services.length]);

	useEffect(() => {
		const viewport = viewportRef.current;
		const node = viewport?.querySelector(`[data-node-id="${selectedId}"]`);
		if (!viewport || !node || window.innerWidth < 768) return;
		const rect = viewport.getBoundingClientRect();
		const box = node.getBoundingClientRect();
		// Mirrors the drawer width in service-panel.tsx: clamp(680px, 66vw, 1120px).
		const drawer = Math.min(1120, Math.max(680, window.innerWidth * 0.66));
		const visibleRight = rect.right - drawer;
		const margin = 32;
		if (box.left >= rect.left + margin && box.right <= visibleRight - margin) {
			return;
		}
		const target = rect.left + (visibleRight - rect.left - box.width) / 2;
		const dx = Math.max(target, rect.left + margin) - box.left;
		const dy =
			box.top < rect.top + margin
				? rect.top + margin - box.top
				: box.bottom > rect.bottom - margin
					? rect.bottom - margin - box.bottom
					: 0;
		setPanning(true);
		setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
		const timer = setTimeout(() => setPanning(false), 300);
		return () => {
			clearTimeout(timer);
			setPanning(false);
		};
	}, [selectedId]);

	const heightOf = (id: string) => heights[id] ?? NODE_HEIGHT;
	const grid = gridPositions(
		services.map((service) => service.id),
		columns,
		heightOf,
	);
	const positionOf = (id: string, at = positions): Point =>
		at[id] ?? grid[id] ?? { x: 0, y: 0 };

	const startDrag = (e: React.PointerEvent, id?: string, origin?: Point) => {
		if (e.button !== 0) return;
		const start = { x: e.clientX, y: e.clientY };
		const from = origin ?? { x: view.x, y: view.y };
		const zoom = view.zoom;
		const current = { id, moved: false };
		drag.current = current;

		const onMove = (event: PointerEvent) => {
			if (pinching.current) {
				current.moved = true;
				return;
			}
			const dx = event.clientX - start.x;
			const dy = event.clientY - start.y;
			if (!current.moved && Math.hypot(dx, dy) < 4) return;
			current.moved = true;
			if (id) {
				setPositions((p) => ({
					...p,
					[id]: { x: from.x + dx / zoom, y: from.y + dy / zoom },
				}));
			} else {
				setView((v) => ({ ...v, x: from.x + dx, y: from.y + dy }));
			}
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			if (id && current.moved) {
				setPositions((p) => {
					localStorage.setItem(storageKey, JSON.stringify(p));
					return p;
				});
			}
			if (!id && !current.moved) onOpen(undefined);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const zoomBy = (factor: number) => {
		const rect = viewportRef.current?.getBoundingClientRect();
		const cx = (rect?.width ?? 0) / 2;
		const cy = (rect?.height ?? 0) / 2;
		setView((v) => {
			const zoom = clampZoom(v.zoom * factor);
			const ratio = zoom / v.zoom;
			return { zoom, x: cx - (cx - v.x) * ratio, y: cy - (cy - v.y) * ratio };
		});
	};

	const fitView = (at = positions) => {
		const rect = viewportRef.current?.getBoundingClientRect();
		if (!rect) return;
		const points = services.map((service) => ({
			...positionOf(service.id, at),
			height: heightOf(service.id),
		}));
		const minX = Math.min(...points.map((p) => p.x));
		const minY = Math.min(...points.map((p) => p.y));
		const width = Math.max(...points.map((p) => p.x)) + NODE_WIDTH - minX;
		const height = Math.max(...points.map((p) => p.y + p.height)) - minY;
		const zoom = clampZoom(
			Math.min(
				1,
				(rect.width - INITIAL_VIEW.x * 2) / width,
				(rect.height - INITIAL_VIEW.y * 2) / height,
			),
		);
		setView({
			zoom,
			x:
				Math.max(INITIAL_VIEW.x, (rect.width - width * zoom) / 2) - minX * zoom,
			y: INITIAL_VIEW.y - minY * zoom,
		});
	};

	const moveTo = (next: Record<string, Point>) => {
		setPositions(next);
		localStorage.setItem(storageKey, JSON.stringify(next));
		fitView(next);
	};

	const toggleArrange = () => {
		if (beforeArrange) {
			moveTo(beforeArrange);
			setBeforeArrange(null);
			return;
		}
		setBeforeArrange(positions);
		moveTo(
			arrangeByConnections(
				services.map((service) => service.id),
				connections,
				heightOf,
			),
		);
	};

	const toggleConnections = () => {
		localStorage.setItem(
			CONNECTIONS_KEY,
			showConnections ? "hidden" : "visible",
		);
		setShowConnections(!showConnections);
	};

	const focusedId = showConnections ? (hoveredId ?? selectedId) : undefined;
	const related = new Set(
		connections.flatMap(({ from, to }) =>
			from === focusedId || to === focusedId ? [from, to] : [],
		),
	);
	const boxes = new Map(
		services.map((service) => {
			const { x, y } = positionOf(service.id);
			const stack = replicas.has(service.id) ? STACK_OFFSET : 0;
			return [
				service.id,
				{
					x,
					y: y - stack,
					width: NODE_WIDTH + stack,
					height: heightOf(service.id) + stack,
				},
			];
		}),
	);

	const runAction = async (
		service: CanvasService,
		action: "deploy" | "start" | "stop",
	) => {
		await runServiceAction(action, service)
			?.then(() => toast.success(`${service.name}: ${action} requested`))
			.catch((error: Error) => toast.error(error.message));
		await Promise.all([
			utils.environment.one.invalidate({ environmentId }),
			utils[service.type].one.invalidate(),
		]);
	};

	const handlers = useRef<CanvasNodeHandlers>(null!);
	handlers.current = {
		startDrag,
		clickCapture: (e) => {
			if (drag.current?.moved) e.stopPropagation();
			drag.current = null;
		},
		open: (service, tab) =>
			onOpen(service.id === selectedId && !tab ? undefined : service.id, tab),
		action: (service, action) =>
			action === "start"
				? runAction(service, action)
				: setConfirm({ service, action }),
		hover: setHoveredId,
	};

	return (
		<div className="relative min-w-0 flex-1 overflow-hidden bg-muted/40">
			{loading ? (
				<div className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(color-mix(in_srgb,var(--foreground)_12%,transparent)_1px,transparent_1px)] bg-size-[22px_22px]">
					<Loader2 className="size-4 animate-spin text-muted-foreground/70" />
				</div>
			) : services.length === 0 ? (
				<EmptyCanvas
					environmentId={environmentId}
					environmentName={environmentName}
					projectName={projectName}
				/>
			) : (
				<>
					<div
						ref={viewportRef}
						tabIndex={-1}
						className="absolute inset-0 cursor-grab touch-none outline-none bg-[radial-gradient(color-mix(in_srgb,var(--foreground)_12%,transparent)_1px,transparent_1px)] select-none active:cursor-grabbing"
						style={{
							backgroundSize: `${22 * view.zoom}px ${22 * view.zoom}px`,
							backgroundPosition: `${view.x}px ${view.y}px`,
							transition: panning
								? "background-position 300ms ease"
								: undefined,
						}}
						onPointerDown={(e) => e.target === e.currentTarget && startDrag(e)}
						onKeyDown={(e) =>
							e.key === "Escape" &&
							e.currentTarget.contains(e.target as Node) &&
							onOpen(undefined)
						}
					>
						<div
							className="pointer-events-none absolute top-0 left-0 origin-top-left"
							style={{
								transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
								transition: panning ? "transform 300ms ease" : undefined,
							}}
						>
							{showConnections && (
								<CanvasConnections
									connections={connections}
									services={services}
									boxes={boxes}
									focusedId={focusedId}
								/>
							)}
							{services.map((service) => {
								const position = positionOf(service.id);
								return (
									<CanvasNode
										key={service.id}
										service={service}
										replicas={replicas.get(service.id)}
										x={position.x}
										y={position.y}
										dimmed={related.size > 0 && !related.has(service.id)}
										selected={service.id === selectedId}
										canDeploy={canDeploy}
										handlers={handlers}
									/>
								);
							})}
						</div>
					</div>
					{!selectedId && (
						<span className="app-label pointer-events-none absolute right-6 bottom-5 max-sm:hidden">
							Drag to move · ⌘ scroll to zoom · right-click for actions
						</span>
					)}
					<div className="absolute top-5 right-6">
						<CreateServiceMenu
							environmentId={environmentId}
							projectName={projectName}
						/>
					</div>
					<div className="absolute bottom-5 left-6 flex border border-input bg-card overflow-hidden rounded-lg">
						<button
							type="button"
							aria-label="Zoom out"
							onClick={() => zoomBy(1 / 1.2)}
							className="flex size-8 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground"
						>
							<MinusIcon className="size-3.5" />
						</button>
						<span className="flex w-12 items-center justify-center border-x border-input font-sans text-[11px] text-muted-foreground">
							{Math.round(view.zoom * 100)}%
						</span>
						<button
							type="button"
							aria-label="Zoom in"
							onClick={() => zoomBy(1.2)}
							className="flex size-8 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground"
						>
							<PlusIcon className="size-3.5" />
						</button>
						<button
							type="button"
							aria-label="Fit to view"
							onClick={() => fitView()}
							className="flex size-8 items-center justify-center border-l border-input text-muted-foreground hover:bg-accent hover:text-foreground"
						>
							<Maximize2Icon className="size-3.5" />
						</button>
						{connections.length > 0 && (
							<>
								<button
									type="button"
									aria-pressed={showConnections}
									onClick={toggleConnections}
									className="flex h-8 items-center gap-1.5 border-l border-input px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
								>
									<SplineIcon className="size-3.5" />
									<span className="max-sm:sr-only">Connections</span>
								</button>
								<button
									type="button"
									onClick={toggleArrange}
									className="flex h-8 items-center gap-1.5 border-l border-input px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
								>
									{beforeArrange ? (
										<Undo2Icon className="size-3.5" />
									) : (
										<NetworkIcon className="size-3.5" />
									)}
									<span className="max-sm:sr-only">
										{beforeArrange ? "Undo arrange" : "Arrange by connections"}
									</span>
								</button>
							</>
						)}
					</div>
				</>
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
					{confirm?.action === "stop" && (
						<ServiceDependents service={confirm.service} />
					)}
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
		</div>
	);
};
