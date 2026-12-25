import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Maximize2Icon, MinusIcon, PlusIcon } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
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
import { api } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";
import { CreateServiceMenu } from "./create-service-menu";
import { EmptyCanvas } from "./empty-canvas";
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

type Point = { x: number; y: number };

const COLUMNS = 4;
const INITIAL_VIEW = { x: 48, y: 80, zoom: 1 };

const gridPosition = (index: number, columns: number): Point => ({
	x: (index % columns) * 260,
	y: Math.floor(index / columns) * 170,
});

const clampZoom = (zoom: number) => Math.min(2, Math.max(0.4, zoom));

type CanvasNodeHandlers = {
	startDrag: (e: React.PointerEvent, id: string, origin: Point) => void;
	clickCapture: (e: React.MouseEvent) => void;
	open: (service: CanvasService, tab?: string) => void;
	action: (service: CanvasService, action: "deploy" | "start" | "stop") => void;
};

const CanvasNode = memo(
	({
		service,
		x,
		y,
		selected,
		canDeploy,
		handlers,
	}: {
		service: CanvasService;
		x: number;
		y: number;
		selected: boolean;
		canDeploy: boolean;
		handlers: { current: CanvasNodeHandlers };
	}) => (
		// Radix modal menus set pointer-events: none on body; without opting out here, a tap on a drawer menu falls through to the node below.
		<div
			data-node-id={service.id}
			className="pointer-events-auto absolute cursor-default [body[style*=pointer-events]_&]:pointer-events-none"
			style={{ left: x, top: y }}
			onPointerDown={(e) => {
				e.stopPropagation();
				handlers.current.startDrag(e, service.id, { x, y });
			}}
			onClickCapture={(e) => handlers.current.clickCapture(e)}
		>
			<ServiceNode
				service={service}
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
	const canCreate = !!permissions?.service.create;

	const storageKey = `project-canvas:${environmentId}`;
	const viewportRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{ id?: string; moved: boolean } | null>(null);
	const pinching = useRef(false);
	const [createAt, setCreateAt] = useState<Point | null>(null);
	const dropPoint = useRef<Point | null>(null);
	const menuOpenedAt = useRef(0);
	const queryClient = useQueryClient();
	const knownIds = useRef<Set<string> | null>(null);
	const columns = Math.min(
		COLUMNS,
		Math.max(1, Math.floor((window.innerWidth - INITIAL_VIEW.x) / 260)),
	);
	const [view, setView] = useState(INITIAL_VIEW);
	const [positions, setPositions] = useState<Record<string, Point>>({});
	const [panning, setPanning] = useState(false);
	const [confirm, setConfirm] = useState<{
		service: CanvasService;
		action: "deploy" | "stop";
	} | null>(null);

	useEffect(() => {
		setPositions(JSON.parse(localStorage.getItem(storageKey) ?? "{}"));
		setView(INITIAL_VIEW);
		knownIds.current = null;
		dropPoint.current = null;
	}, [storageKey]);

	const serviceIds = services.map((s) => s.id).join(",");
	useEffect(() => {
		const ids = serviceIds ? serviceIds.split(",") : [];
		const known = knownIds.current;
		knownIds.current = new Set(ids);
		const point = dropPoint.current;
		if (!known || !point) return;
		const fresh = ids.filter((id) => !known.has(id));
		// Applications and compose open their drawer once created, which singles them out from services other people add meanwhile.
		const added =
			selectedId && fresh.includes(selectedId) ? [selectedId] : fresh;
		if (added.length === 0) return;
		dropPoint.current = null;
		// A service created from the right-click menu lands where the menu was opened.
		setPositions((p) => {
			const next = { ...p };
			added.forEach((id, i) => {
				next[id] = { x: point.x + i * 24, y: point.y + i * 24 };
			});
			localStorage.setItem(storageKey, JSON.stringify(next));
			return next;
		});
	}, [serviceIds, storageKey, selectedId]);

	const openCreateMenu = (e: React.MouseEvent<HTMLDivElement>) => {
		// With services on the canvas only its background counts; the empty canvas has no background of its own, so anything but its buttons does.
		const onBackground =
			services.length === 0
				? !(e.target as HTMLElement).closest("button, a")
				: e.target === e.currentTarget;
		if (!onBackground || !canCreate) return;
		e.preventDefault();
		menuOpenedAt.current = Date.now();
		const rect = e.currentTarget.getBoundingClientRect();
		dropPoint.current = {
			x: (e.clientX - rect.left - view.x) / view.zoom,
			y: (e.clientY - rect.top - view.y) / view.zoom,
		};
		setCreateAt({ x: e.clientX, y: e.clientY });
	};
	const closeCreateMenu = () => {
		setCreateAt(null);
		// A dismissed menu must not leave its point behind for the next service created some other way.
		const created = queryClient
			.getMutationCache()
			.getAll()
			.some((m) => m.state.submittedAt >= menuOpenedAt.current);
		if (!created) {
			dropPoint.current = null;
			return;
		}
		const point = dropPoint.current;
		// The new service only shows up after the list refetches, so the point outlives the menu briefly.
		setTimeout(() => {
			if (dropPoint.current === point) dropPoint.current = null;
		}, 15000);
	};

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

	const positionOf = (id: string, index: number) =>
		positions[id] ?? gridPosition(index, columns);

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

	const fitView = () => {
		const rect = viewportRef.current?.getBoundingClientRect();
		if (!rect) return;
		const points = services.map((service, index) =>
			positionOf(service.id, index),
		);
		const minX = Math.min(...points.map((p) => p.x));
		const minY = Math.min(...points.map((p) => p.y));
		const width = Math.max(...points.map((p) => p.x)) + 220 - minX;
		const height = Math.max(...points.map((p) => p.y)) + 140 - minY;
		const zoom = clampZoom(
			Math.min(
				1,
				(rect.width - INITIAL_VIEW.x * 2) / width,
				(rect.height - INITIAL_VIEW.y * 2) / height,
			),
		);
		setView({
			zoom,
			x: INITIAL_VIEW.x - minX * zoom,
			y: INITIAL_VIEW.y - minY * zoom,
		});
	};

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
	};

	return (
		<div
			className="relative min-w-0 flex-1 overflow-hidden bg-muted/40"
			onContextMenu={
				!loading && services.length === 0 ? openCreateMenu : undefined
			}
		>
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
						onContextMenu={openCreateMenu}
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
							{services.map((service, index) => {
								const position = positionOf(service.id, index);
								return (
									<CanvasNode
										key={service.id}
										service={service}
										x={position.x}
										y={position.y}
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
							onClick={fitView}
							className="flex size-8 items-center justify-center border-l border-input text-muted-foreground hover:bg-accent hover:text-foreground"
						>
							<Maximize2Icon className="size-3.5" />
						</button>
					</div>
				</>
			)}
			{createAt && (
				<CreateServiceMenu
					key={`${createAt.x}-${createAt.y}`}
					environmentId={environmentId}
					projectName={projectName}
					anchor={createAt}
					onClose={closeCreateMenu}
				/>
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
