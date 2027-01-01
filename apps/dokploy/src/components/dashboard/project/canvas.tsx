import { PlusIcon, X } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CanvasSkeleton } from "~/components/layouts/page-skeletons";
import { Button } from "~/components/ui/button";
import { animate, prefersReducedMotion } from "~/lib/motion";
import { api } from "~/utils/api";
import { BulkActions } from "./bulk-actions";
import { CanvasConnections } from "./canvas-connections";
import { CanvasControls } from "./canvas-controls";
import {
	type Card,
	type Connection,
	cardHeight,
	connectionLines,
	NODE_HEIGHT,
	NODE_WIDTH,
	type Point,
	type Port,
	placeServices,
	VOLUME_HEIGHT,
} from "./canvas-layout";
import { CreateServiceDialog } from "./create-service-dialog";
import { EmptyCanvas } from "./empty-canvas";
import { preloadServicePanel } from "./service-details";
import { ServiceNode } from "./service-node";
import { toggleId } from "./service-selection";
import type { CanvasService } from "./services";
import { type NodeAction, useNodeActions } from "./use-node-actions";
import { type ServiceUsage, useServiceUsage } from "./use-service-usage";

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
const PADDING = { x: 72, y: 80 };
type View = Point & { zoom: number };

const INITIAL_VIEW: View = { x: PADDING.x, y: PADDING.y, zoom: 1 };
const LOCK_KEY = "project-canvas-locked";
const NO_CONNECTIONS: Connection[] = [];
const NO_NAMES: string[] = [];

const ARROWS: Record<string, Point> = {
	ArrowUp: { x: 0, y: -1 },
	ArrowDown: { x: 0, y: 1 },
	ArrowLeft: { x: -1, y: 0 },
	ArrowRight: { x: 1, y: 0 },
};

const readPositions = (key: string): Record<string, Point> =>
	JSON.parse(localStorage.getItem(key) ?? "{}");

const clampZoom = (zoom: number) => Math.min(2, Math.max(0.4, zoom));

type CanvasNodeHandlers = {
	startDrag: (e: React.PointerEvent, id: string, origin: Point) => void;
	clickCapture: (e: React.MouseEvent, id: string) => void;
	keyDown: (e: React.KeyboardEvent, id: string, origin: Point) => void;
	toggle: (id: string) => void;
	hover: (id: string | undefined) => void;
	open: (service: CanvasService, tab?: string) => void;
	action: (service: CanvasService, action: NodeAction) => void;
};

const CanvasNode = memo(
	({
		service,
		x,
		y,
		selected,
		checked,
		canSelect,
		canDeploy,
		usage,
		canSeeUsage,
		loadingUsage,
		uses,
		ports,
		handlers,
	}: {
		service: CanvasService;
		x: number;
		y: number;
		selected: boolean;
		checked: boolean;
		canSelect: boolean;
		canDeploy: boolean;
		usage?: ServiceUsage;
		canSeeUsage: boolean;
		loadingUsage: boolean;
		uses: string[];
		ports: string;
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
			onClickCapture={(e) => handlers.current.clickCapture(e, service.id)}
			onKeyDown={(e) => handlers.current.keyDown(e, service.id, { x, y })}
			onPointerEnter={() => handlers.current.hover(service.id)}
			onPointerLeave={() => handlers.current.hover(undefined)}
		>
			<ServiceNode
				service={service}
				selected={selected}
				checked={checked}
				onToggleChecked={
					canSelect ? () => handlers.current.toggle(service.id) : undefined
				}
				canDeploy={canDeploy}
				usage={usage}
				canSeeUsage={canSeeUsage}
				loadingUsage={loadingUsage}
				uses={uses}
				ports={ports}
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
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { canDeploy, canSelect, act, dialog } = useNodeActions(environmentId);
	const { usage, canSeeUsage, loadingUsage } = useServiceUsage(environmentId);
	const canCreate = !!permissions?.service.create;
	const [creating, setCreating] = useState(false);
	const [checkedIds, setCheckedIds] = useState<string[]>([]);
	const checked =
		canSelect && !selectedId
			? services.filter((s) => checkedIds.includes(s.id))
			: [];
	const hasChecked = checked.length > 0;

	const storageKey = `project-canvas:${environmentId}`;
	const storageKeyRef = useRef(storageKey);
	storageKeyRef.current = storageKey;
	const viewportRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{ id?: string; moved: boolean } | null>(null);
	const pinching = useRef(false);
	const fittedKey = useRef<string | null>(null);
	const columns = Math.min(
		COLUMNS,
		Math.max(1, Math.floor(window.innerWidth / (NODE_WIDTH + PADDING.x))),
	);
	const [view, setView] = useState(INITIAL_VIEW);
	const viewRef = useRef(view);
	viewRef.current = view;
	/** Set while the canvas is moved aside for the service panel, to go back once it closes. */
	const autoPan = useRef<{ from: View; to: View } | null>(null);
	const [saved, setSaved] = useState<Record<string, Point>>({});
	const [hoveredId, setHoveredId] = useState<string>();
	const [locked, setLocked] = useState(
		() => localStorage.getItem(LOCK_KEY) === "true",
	);
	const { data: connections = NO_CONNECTIONS, isPending: findingConnections } =
		api.environment.connections.useQuery(
			{ environmentId },
			{ refetchInterval: 30_000 },
		);
	// Connections decide where cards go, so showing cards before they arrive would make them jump.
	const ready = !loading && !findingConnections && services.length > 0;
	const positions = useMemo(
		() =>
			placeServices(
				services.map((service) => service.id),
				connections,
				saved,
				columns,
			),
		[services, connections, saved, columns],
	);
	const positionsRef = useRef(positions);
	positionsRef.current = positions;
	const cards = useMemo(() => {
		const result: Record<string, Card> = {};
		for (const { id, volumes } of services) {
			const position = positions[id];
			if (position) {
				result[id] = {
					...position,
					height: cardHeight(
						volumes.length > 0 || !!usage.get(id)?.volumeCount,
					),
				};
			}
		}
		return result;
	}, [services, positions, usage]);
	const lines = useMemo(
		() => connectionLines(connections, cards),
		[connections, cards],
	);
	// Strings, so dragging one card doesn't re-render the others.
	const ports = useMemo(() => {
		const byCard = new Map<string, Set<string>>();
		const add = (id: string, { side, at }: Port) =>
			byCard.set(id, (byCard.get(id) ?? new Set()).add(`${side}:${at}`));
		for (const { source, target, start, hasDot } of lines) {
			// Two services that use each other share a line with an arrow at both ends.
			const hasArrow = lines.some(
				(l) => l.source === target && l.target === source,
			);
			if (hasDot && !hasArrow) add(source, start);
		}
		return new Map([...byCard].map(([id, set]) => [id, [...set].join(" ")]));
	}, [lines]);
	const uses = useMemo(() => {
		const names = new Map(services.map((s) => [s.id, s.name]));
		const uses = new Map<string, string[]>();
		for (const { source, target } of connections) {
			const name = names.get(target);
			if (name) uses.set(source, [...(uses.get(source) ?? []), name]);
		}
		return uses;
	}, [services, connections]);
	const [panning, setPanning] = useState(false);
	const glideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const stopCards = useRef<(() => void) | null>(null);

	useEffect(() => {
		setSaved(readPositions(storageKey));
		setCheckedIds([]);
		autoPan.current = null;
		return () => stopCards.current?.();
	}, [storageKey]);
	useEffect(() => () => clearTimeout(glideTimer.current ?? undefined), []);

	useEffect(() => {
		if (!hasChecked) return;
		const onKeyDown = (e: KeyboardEvent) => {
			// Radix prevents the Escape that closes an open menu or dialog.
			if (e.key === "Escape" && !e.defaultPrevented) setCheckedIds([]);
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [hasChecked]);

	const glide = () => {
		if (prefersReducedMotion()) return;
		clearTimeout(glideTimer.current ?? undefined);
		setPanning(true);
		glideTimer.current = setTimeout(() => setPanning(false), 300);
	};

	const fitView = (points = Object.values(positions)) => {
		const rect = viewportRef.current?.getBoundingClientRect();
		if (!rect || points.length === 0) return;
		const minX = Math.min(...points.map((p) => p.x));
		const minY = Math.min(...points.map((p) => p.y));
		const width = Math.max(...points.map((p) => p.x)) + NODE_WIDTH - minX;
		const height =
			Math.max(...points.map((p) => p.y)) + NODE_HEIGHT + VOLUME_HEIGHT - minY;
		const zoom = clampZoom(
			Math.min(
				1,
				(rect.width - PADDING.x * 2) / width,
				(rect.height - PADDING.y * 2) / height,
			),
		);
		setView({
			zoom,
			// Never centred past the left edge: at the smallest zoom a big project can be wider than the screen.
			x: Math.max(16, (rect.width - width * zoom) / 2) - minX * zoom,
			y: Math.max(PADDING.y, (rect.height - height * zoom) / 2) - minY * zoom,
		});
	};

	useEffect(() => {
		if (!ready || fittedKey.current === storageKey) return;
		fittedKey.current = storageKey;
		fitView(
			Object.values(
				placeServices(
					services.map((service) => service.id),
					connections,
					readPositions(storageKey),
					columns,
				),
			),
		);
	});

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
	}, [ready]);

	useEffect(() => {
		if (!selectedId) {
			// Someone who moved the canvas meanwhile wants it where they left it.
			if (autoPan.current?.to === viewRef.current) {
				glide();
				setView(autoPan.current.from);
			}
			autoPan.current = null;
			return;
		}
		const viewport = viewportRef.current;
		const drawer = document.querySelector<HTMLElement>(
			'aside[aria-label="Service details"]',
		);
		if (!viewport || !drawer) return;
		const reveal = () => {
			const node = viewport.querySelector<HTMLElement>(
				`[data-node-id="${selectedId}"]`,
			);
			if (!node || window.innerWidth < 1024) return;
			// Worked out from the view, as the card may still be gliding on screen.
			const current = viewRef.current;
			const left = current.x + node.offsetLeft * current.zoom;
			const top = current.y + node.offsetTop * current.zoom;
			const width = node.offsetWidth * current.zoom;
			const bottom = top + node.offsetHeight * current.zoom;
			const visibleWidth = viewport.clientWidth - drawer.offsetWidth;
			const margin = 32;
			if (left >= margin && left + width <= visibleWidth - margin) return;
			const dx = Math.max((visibleWidth - width) / 2, margin) - left;
			const dy =
				top < margin
					? margin - top
					: bottom > viewport.clientHeight - margin
						? viewport.clientHeight - margin - bottom
						: 0;
			const to = { ...current, x: current.x + dx, y: current.y + dy };
			autoPan.current = {
				from: autoPan.current?.to === current ? autoPan.current.from : current,
				to,
			};
			glide();
			setView(to);
		};
		// On a direct link the cards are being fitted to the screen in this same pass, so measure after it.
		const frame = requestAnimationFrame(reveal);
		let timer: ReturnType<typeof setTimeout> | undefined;
		let initial = true;
		const resizes = new ResizeObserver(() => {
			if (initial) {
				initial = false;
				return;
			}
			clearTimeout(timer);
			timer = setTimeout(reveal, 150);
		});
		resizes.observe(drawer);
		return () => {
			cancelAnimationFrame(frame);
			resizes.disconnect();
			clearTimeout(timer);
		};
	}, [selectedId, ready]);

	const savePositions = (next: Record<string, Point>) => {
		setSaved(next);
		localStorage.setItem(storageKey, JSON.stringify(next));
	};

	const startDrag = (e: React.PointerEvent, id?: string, origin?: Point) => {
		if (e.button !== 0 || (id && locked)) return;
		stopCards.current?.();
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
				setSaved((p) => ({
					...p,
					[id]: { x: from.x + dx / zoom, y: from.y + dy / zoom },
				}));
			} else {
				setView((v) => ({ ...v, x: from.x + dx, y: from.y + dy }));
			}
		};
		const onUp = (event: PointerEvent) => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			if (id && current.moved) {
				setSaved((p) => {
					localStorage.setItem(storageKey, JSON.stringify(p));
					return p;
				});
			}
			if (!id && !current.moved && !event.shiftKey) {
				setCheckedIds([]);
				onOpen(undefined);
			}
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const zoomBy = (factor: number) => {
		glide();
		const rect = viewportRef.current?.getBoundingClientRect();
		const cx = (rect?.width ?? 0) / 2;
		const cy = (rect?.height ?? 0) / 2;
		setView((v) => {
			const zoom = clampZoom(v.zoom * factor);
			const ratio = zoom / v.zoom;
			return { zoom, x: cx - (cx - v.x) * ratio, y: cy - (cy - v.y) * ratio };
		});
	};

	const moveCards = (next: Record<string, Point>) => {
		stopCards.current?.();
		localStorage.setItem(storageKey, JSON.stringify(next));
		const target = placeServices(
			services.map((service) => service.id),
			connections,
			next,
			columns,
		);
		glide();
		fitView(Object.values(target));
		if (prefersReducedMotion()) {
			setSaved(next);
			return;
		}
		// Undo calls this from an older render, where positions are the ones it goes back to.
		const from = positionsRef.current;
		// In JS rather than CSS, so the lines follow the cards.
		stopCards.current = animate(450, (progress) => {
			if (progress === 1) {
				setSaved(next);
				return;
			}
			setSaved(
				Object.fromEntries(
					Object.entries(target).map(([id, to]) => {
						const start = from[id] ?? to;
						return [
							id,
							{
								x: start.x + (to.x - start.x) * progress,
								y: start.y + (to.y - start.y) * progress,
							},
						];
					}),
				),
			);
		});
	};

	const tidyUp = () => {
		const previous = saved;
		moveCards({});
		if (Object.keys(previous).length === 0) return;
		toast.success("Cards tidied up", {
			action: {
				label: "Undo",
				onClick: () => {
					if (storageKeyRef.current === storageKey) moveCards(previous);
					else localStorage.setItem(storageKey, JSON.stringify(previous));
				},
			},
		});
	};

	const toggleLock = () => {
		localStorage.setItem(LOCK_KEY, String(!locked));
		setLocked(!locked);
	};

	const onCanvasKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
		// Menus and dialogs opened from a card render elsewhere but still bubble here through React.
		if (!e.currentTarget.contains(e.target as Node)) return;
		if (e.metaKey || e.ctrlKey || e.altKey) return;
		const arrow = ARROWS[e.key];
		if (e.key === "Escape") onOpen(undefined);
		else if (e.key === "+" || e.key === "=") zoomBy(1.2);
		else if (e.key === "-") zoomBy(1 / 1.2);
		else if (e.key === "0") {
			glide();
			fitView();
		} else if (arrow) {
			e.preventDefault();
			setView((v) => ({ ...v, x: v.x - arrow.x * 40, y: v.y - arrow.y * 40 }));
		}
	};

	const toggleChecked = (id: string) => {
		if (selectedId) onOpen(undefined);
		setCheckedIds((ids) => toggleId(ids, id));
	};

	const handlers = useRef<CanvasNodeHandlers>(null!);
	handlers.current = {
		startDrag,
		clickCapture: (e, id) => {
			const moved = drag.current?.moved;
			drag.current = null;
			if (moved) {
				e.stopPropagation();
				return;
			}
			// Clicks in the card's menu, rendered elsewhere, also pass through here.
			if (
				!canSelect ||
				!e.shiftKey ||
				!e.currentTarget.contains(e.target as Node)
			) {
				return;
			}
			e.stopPropagation();
			toggleChecked(id);
		},
		toggle: toggleChecked,
		keyDown: (e, id, origin) => {
			const arrow = ARROWS[e.key];
			if (!arrow || !e.currentTarget.contains(e.target as Node)) return;
			e.preventDefault();
			e.stopPropagation();
			if (locked) return;
			const step = e.shiftKey ? 50 : 10;
			savePositions({
				...saved,
				[id]: { x: origin.x + arrow.x * step, y: origin.y + arrow.y * step },
			});
		},
		hover: (id) => {
			setHoveredId(id);
			const service = services.find((s) => s.id === id);
			if (service) preloadServicePanel(service);
		},
		open: (service, tab) => {
			setCheckedIds([]);
			onOpen(service.id === selectedId && !tab ? undefined : service.id, tab);
		},
		action: act,
	};

	const openCreate = (e: React.MouseEvent) => {
		if (!canCreate) return;
		e.preventDefault();
		setCreating(true);
	};

	return (
		<div className="relative min-w-0 flex-1 overflow-hidden bg-background">
			{loading || (findingConnections && services.length > 0) ? (
				<div className="absolute inset-0 flex">
					<CanvasSkeleton />
				</div>
			) : services.length === 0 ? (
				<EmptyCanvas
					environmentId={environmentId}
					environmentName={environmentName}
					projectName={projectName}
					onContextMenu={openCreate}
				/>
			) : (
				<>
					<div
						ref={viewportRef}
						role="application"
						aria-label="Services canvas"
						// biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys pan the canvas, so it has to take focus
						tabIndex={0}
						className="absolute inset-0 cursor-grab touch-none outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset bg-[radial-gradient(color-mix(in_srgb,var(--foreground)_12%,transparent)_1px,transparent_1px)] select-none active:cursor-grabbing"
						style={{
							backgroundSize: `${22 * view.zoom}px ${22 * view.zoom}px`,
							backgroundPosition: `${view.x}px ${view.y}px`,
							transition: panning
								? "background-position 300ms ease, background-size 300ms ease"
								: undefined,
						}}
						onPointerDown={(e) => e.target === e.currentTarget && startDrag(e)}
						onContextMenu={(e) => e.target === e.currentTarget && openCreate(e)}
						onKeyDown={onCanvasKeyDown}
					>
						<div
							className="pointer-events-none absolute top-0 left-0 origin-top-left"
							style={{
								transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
								transition: panning ? "transform 300ms ease" : undefined,
							}}
						>
							<CanvasConnections
								lines={lines}
								services={services}
								activeId={hoveredId ?? selectedId}
							/>
							{services.map((service) => {
								const position = positions[service.id];
								if (!position) return null;
								return (
									<CanvasNode
										key={service.id}
										service={service}
										x={position.x}
										y={position.y}
										selected={service.id === selectedId}
										checked={checked.includes(service)}
										canSelect={canSelect}
										canDeploy={canDeploy}
										usage={usage.get(service.id)}
										canSeeUsage={canSeeUsage}
										loadingUsage={loadingUsage}
										uses={uses.get(service.id) ?? NO_NAMES}
										ports={ports.get(service.id) ?? ""}
										handlers={handlers}
									/>
								);
							})}
						</div>
					</div>
					{hasChecked && (
						<div
							role="toolbar"
							aria-label="Selected services"
							className="absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-border bg-card py-2 pr-2 pl-4 text-sm whitespace-nowrap shadow-lg"
						>
							<span className="tabular-nums">{checked.length} selected</span>
							<BulkActions
								services={checked}
								environmentId={environmentId}
								onDone={setCheckedIds}
							/>
							<Button
								variant="ghost"
								size="icon"
								className="size-8"
								aria-label="Clear selection"
								title="Clear selection (Esc)"
								onClick={() => setCheckedIds([])}
							>
								<X />
							</Button>
						</div>
					)}
					{!selectedId && !hasChecked && (
						<span className="app-label pointer-events-none absolute right-6 bottom-5 max-sm:hidden">
							Drag to move · ⌘ scroll to zoom ·{" "}
							{canSelect && "shift-click to select · "}right-click for actions
						</span>
					)}
					{canCreate && (
						<Button
							className="absolute top-5 right-6 h-9 gap-2 px-4 font-semibold"
							onClick={() => setCreating(true)}
						>
							<PlusIcon className="size-4" />
							Create
						</Button>
					)}
				</>
			)}
			<div className="absolute bottom-5 left-6 flex flex-col gap-2">
				{ready && (
					<CanvasControls
						zoom={view.zoom}
						locked={locked}
						onZoomIn={() => zoomBy(1.2)}
						onZoomOut={() => zoomBy(1 / 1.2)}
						onFit={() => {
							glide();
							fitView();
						}}
						onTidy={tidyUp}
						onToggleLock={toggleLock}
					/>
				)}
			</div>
			{canCreate && (
				<CreateServiceDialog
					key={environmentId}
					environmentId={environmentId}
					projectName={projectName}
					open={creating}
					onOpenChange={setCreating}
				/>
			)}
			{dialog}
		</div>
	);
};
