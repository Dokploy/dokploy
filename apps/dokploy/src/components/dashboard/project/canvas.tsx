import { Loader2, Maximize2Icon, MinusIcon, PlusIcon } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CreateServiceMenu } from "./create-service-menu";
import { EmptyCanvas } from "./empty-canvas";
import { ServiceNode } from "./service-node";
import {
	SELECTED_NODE_CLASS,
	SelectionBar,
	ServiceCheckbox,
	toggleId,
} from "./service-selection";
import type { CanvasService } from "./services";
import { type NodeAction, useNodeActions } from "./use-node-actions";

interface Props {
	services: CanvasService[];
	environmentId: string;
	environmentName?: string;
	projectName?: string;
	loading?: boolean;
	onOpen: (serviceId: string, tab?: string) => void;
}

type Point = { x: number; y: number };

const COLUMNS = 4;
const INITIAL_VIEW = { x: 48, y: 80, zoom: 1 };

const gridPosition = (index: number, columns: number): Point => ({
	x: (index % columns) * 260,
	y: Math.floor(index / columns) * 260,
});

const clampZoom = (zoom: number) => Math.min(2, Math.max(0.4, zoom));

type CanvasNodeHandlers = {
	startDrag: (e: React.PointerEvent, id: string, origin: Point) => void;
	clickCapture: (e: React.MouseEvent) => void;
	open: (service: CanvasService, tab?: string) => void;
	action: (service: CanvasService, action: NodeAction) => void;
	toggle: (id: string) => void;
};

const CanvasNode = memo(
	({
		service,
		x,
		y,
		canDeploy,
		canSelect,
		selected,
		handlers,
	}: {
		service: CanvasService;
		x: number;
		y: number;
		canDeploy: boolean;
		canSelect: boolean;
		selected: boolean;
		handlers: { current: CanvasNodeHandlers };
	}) => (
		// Radix modal menus set pointer-events: none on body; without opting out here, a tap on a drawer menu falls through to the node below.
		<div
			data-node-id={service.id}
			className="group/card pointer-events-auto absolute cursor-default [body[style*=pointer-events]_&]:pointer-events-none"
			style={{ left: x, top: y }}
			onPointerDown={(e) => {
				e.stopPropagation();
				handlers.current.startDrag(e, service.id, { x, y });
			}}
			onClickCapture={(e) => handlers.current.clickCapture(e)}
		>
			<ServiceNode
				service={service}
				canDeploy={canDeploy}
				className={selected ? SELECTED_NODE_CLASS : undefined}
				onOpen={(tab) => handlers.current.open(service, tab)}
				onAction={(action) => handlers.current.action(service, action)}
			/>
			{canSelect && (
				<ServiceCheckbox
					name={service.name}
					selected={selected}
					onToggle={() => handlers.current.toggle(service.id)}
				/>
			)}
		</div>
	),
);

export const Canvas = ({
	services,
	environmentId,
	environmentName,
	projectName,
	loading,
	onOpen,
}: Props) => {
	const { canDeploy, canSelect, act, dialog } = useNodeActions(environmentId);

	const storageKey = `project-canvas:${environmentId}`;
	const viewportRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{ id?: string; moved: boolean } | null>(null);
	const pinching = useRef(false);
	const [selectedIds, setSelectedIds] = useState<string[]>([]);
	const [columns, setColumns] = useState(COLUMNS);
	const [view, setView] = useState(INITIAL_VIEW);
	const [positions, setPositions] = useState<Record<string, Point>>({});

	useLayoutEffect(() => {
		const viewport = viewportRef.current;
		if (!viewport) return;
		const observer = new ResizeObserver(([entry]) => {
			const width = entry?.contentRect.width;
			// Hidden while a service is open.
			if (!width) return;
			setColumns(
				Math.min(
					COLUMNS,
					Math.max(1, Math.floor((width - INITIAL_VIEW.x) / 260)),
				),
			);
		});
		observer.observe(viewport);
		return () => observer.disconnect();
	}, [services.length]);

	useEffect(() => {
		setPositions(JSON.parse(localStorage.getItem(storageKey) ?? "{}"));
		setView(INITIAL_VIEW);
	}, [storageKey]);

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
		const height = Math.max(...points.map((p) => p.y)) + 240 - minY;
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

	const handlers = useRef<CanvasNodeHandlers>(null!);
	handlers.current = {
		startDrag,
		clickCapture: (e) => {
			if (drag.current?.moved) {
				e.preventDefault();
				e.stopPropagation();
			}
			drag.current = null;
		},
		open: (service, tab) => onOpen(service.id, tab),
		action: act,
		toggle: (id) => setSelectedIds((ids) => toggleId(ids, id)),
	};

	return (
		<div className="relative min-w-0 flex-1 overflow-hidden">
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
						className="absolute inset-0 cursor-grab touch-none outline-none bg-[radial-gradient(color-mix(in_srgb,var(--foreground)_12%,transparent)_1px,transparent_1px)] select-none active:cursor-grabbing"
						style={{
							backgroundSize: `${22 * view.zoom}px ${22 * view.zoom}px`,
							backgroundPosition: `${view.x}px ${view.y}px`,
						}}
						onPointerDown={(e) => e.target === e.currentTarget && startDrag(e)}
					>
						<div
							className="pointer-events-none absolute top-0 left-0 origin-top-left"
							style={{
								transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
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
										canDeploy={canDeploy}
										canSelect={canSelect}
										selected={selectedIds.includes(service.id)}
										handlers={handlers}
									/>
								);
							})}
						</div>
					</div>
					<span className="app-label pointer-events-none absolute right-6 bottom-5 max-sm:hidden">
						Drag to move · ⌘ scroll to zoom · right-click for actions
					</span>
					{canSelect && (
						<SelectionBar
							services={services}
							selectedIds={selectedIds}
							environmentId={environmentId}
							onChange={setSelectedIds}
							className="absolute top-5 left-1 gap-1.5 rounded-lg bg-background pl-2 sm:left-4 sm:gap-4"
						/>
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
						<span className="flex w-12 items-center justify-center border-x border-input font-sans text-[12px] text-muted-foreground">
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
			{dialog}
		</div>
	);
};
