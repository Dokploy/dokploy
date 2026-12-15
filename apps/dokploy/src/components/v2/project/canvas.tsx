import { Loader2, Maximize2Icon, MinusIcon, PlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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

const gridPosition = (index: number): Point => ({
	x: (index % COLUMNS) * 260,
	y: Math.floor(index / COLUMNS) * 170,
});

const clampZoom = (zoom: number) => Math.min(2, Math.max(0.4, zoom));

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

	const storageKey = `v2-canvas:${environmentId}`;
	const viewportRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{ id?: string; moved: boolean } | null>(null);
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
		viewport.addEventListener("wheel", onWheel, { passive: false });
		return () => viewport.removeEventListener("wheel", onWheel);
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
		positions[id] ?? gridPosition(index);

	const startDrag = (e: React.PointerEvent, id?: string, origin?: Point) => {
		if (e.button !== 0) return;
		const start = { x: e.clientX, y: e.clientY };
		const from = origin ?? { x: view.x, y: view.y };
		const zoom = view.zoom;
		const current = { id, moved: false };
		drag.current = current;

		const onMove = (event: PointerEvent) => {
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

	return (
		<div className="relative min-w-0 flex-1 overflow-hidden bg-v2-canvas">
			{loading ? (
				<div className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(color-mix(in_srgb,var(--v2-text)_12%,transparent)_1px,transparent_1px)] bg-size-[22px_22px]">
					<Loader2 className="size-4 animate-spin text-v2-faint" />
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
						className="absolute inset-0 cursor-grab touch-none outline-none bg-[radial-gradient(color-mix(in_srgb,var(--v2-text)_12%,transparent)_1px,transparent_1px)] select-none active:cursor-grabbing"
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
							{services.map((service, index) => {
								const position = positionOf(service.id, index);
								return (
									<div
										key={service.id}
										data-node-id={service.id}
										className="pointer-events-auto absolute cursor-default"
										style={{ left: position.x, top: position.y }}
										onPointerDown={(e) => {
											e.stopPropagation();
											startDrag(e, service.id, position);
										}}
										onClickCapture={(e) => {
											if (drag.current?.moved) e.stopPropagation();
											drag.current = null;
										}}
									>
										<ServiceNode
											service={service}
											selected={service.id === selectedId}
											dimmed={!!selectedId && service.id !== selectedId}
											canDeploy={canDeploy}
											onOpen={(tab) =>
												onOpen(
													service.id === selectedId && !tab
														? undefined
														: service.id,
													tab,
												)
											}
											onAction={(action) =>
												action === "start"
													? runAction(service, action)
													: setConfirm({ service, action })
											}
										/>
									</div>
								);
							})}
						</div>
					</div>
					{!selectedId && (
						<span className="v2-label pointer-events-none absolute right-6 bottom-5 max-sm:hidden">
							Drag to move · ⌘ scroll to zoom · right-click for actions
						</span>
					)}
					<div className="absolute top-5 right-6">
						<CreateServiceMenu
							environmentId={environmentId}
							projectName={projectName}
						/>
					</div>
					<div className="absolute bottom-5 left-6 flex border border-v2-border bg-v2-surface overflow-hidden rounded-lg">
						<button
							type="button"
							aria-label="Zoom out"
							onClick={() => zoomBy(1 / 1.2)}
							className="flex size-8 items-center justify-center text-v2-muted hover:bg-v2-hover hover:text-v2-text"
						>
							<MinusIcon className="size-3.5" />
						</button>
						<span className="flex w-12 items-center justify-center border-x border-v2-border font-mono-v2 text-[11px] text-v2-muted">
							{Math.round(view.zoom * 100)}%
						</span>
						<button
							type="button"
							aria-label="Zoom in"
							onClick={() => zoomBy(1.2)}
							className="flex size-8 items-center justify-center text-v2-muted hover:bg-v2-hover hover:text-v2-text"
						>
							<PlusIcon className="size-3.5" />
						</button>
						<button
							type="button"
							aria-label="Reset view"
							onClick={() => setView(INITIAL_VIEW)}
							className="flex size-8 items-center justify-center border-l border-v2-border text-v2-muted hover:bg-v2-hover hover:text-v2-text"
						>
							<Maximize2Icon className="size-3.5" />
						</button>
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
