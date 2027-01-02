import {
	type ComponentType,
	type CSSProperties,
	lazy,
	type PointerEvent as ReactPointerEvent,
	Suspense,
	useEffect,
	useRef,
	useState,
} from "react";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";
import {
	ServiceDrawerClosingContext,
	ServiceLayoutContext,
} from "./service-layout";
import type { CanvasService } from "./services";
import { useCloseService } from "./use-close-service";

type Panel = ComponentType<{ service: CanvasService }>;
type PanelKind = "application" | "compose" | "database";

// Each panel pulls in every tab of its service type, so they load only once a service is opened.
const LOADERS: Record<PanelKind, () => Promise<{ default: Panel }>> = {
	application: () =>
		import("./application-panel").then((m) => ({
			default: m.ApplicationPanel,
		})),
	compose: () =>
		import("./compose-panel").then((m) => ({ default: m.ComposePanel })),
	database: () =>
		import("./database-panel").then((m) => ({ default: m.DatabasePanel })),
};

const loaded: Partial<Record<PanelKind, Panel>> = {};

const load = async (kind: PanelKind) => {
	const panel = await LOADERS[kind]();
	loaded[kind] = panel.default;
	return panel;
};

const LAZY_PANELS: Record<PanelKind, Panel> = {
	application: lazy(() => load("application")),
	compose: lazy(() => load("compose")),
	database: lazy(() => load("database")),
};

const kindOf = ({ type }: Pick<CanvasService, "type">): PanelKind =>
	type === "application" || type === "compose" ? type : "database";

/** Called ahead of the click, so the panel is usually there by then. */
export const preloadServicePanel = (service: Pick<CanvasService, "type">) => {
	// A failed load surfaces when the panel is opened.
	load(kindOf(service)).catch(() => {});
};

const PanelSkeleton = () => (
	<>
		<div className="flex flex-col gap-3 px-[22px] pt-5">
			<div className="flex items-center gap-3">
				<Skeleton className="size-9" />
				<div className="flex flex-1 flex-col gap-1.5">
					<Skeleton className="h-4 w-32" />
					<Skeleton className="h-3 w-56 max-w-full" />
				</div>
			</div>
			<div className="flex h-10 items-center gap-4 border-b border-border">
				{[80, 40, 64, 72].map((width) => (
					<Skeleton key={width} className="h-3" style={{ width }} />
				))}
			</div>
		</div>
		<div className="flex flex-col gap-3 px-[22px] py-5">
			<Skeleton className="h-16 w-full" />
			<Skeleton className="h-16 w-full" />
			<Skeleton className="h-16 w-full" />
		</div>
	</>
);

const PanelContent = ({ service }: { service: CanvasService }) => {
	// React keeps a Suspense fallback up for 300ms even when the code is already there, so skip lazy then.
	// In state because swapping one for the other later would remount the panel.
	const [Content] = useState(
		() => loaded[kindOf(service)] ?? LAZY_PANELS[kindOf(service)],
	);
	return <Content service={service} />;
};

const isDrawerStacked = () => "drawerStacked" in document.body.dataset;

const RATIO_KEY = "service-panel-ratio";
// The canvas keeps between 30% and 55% of the space.
const MIN_RATIO = 0.45;
const MAX_RATIO = 0.7;

const CLOSE_MS = 250;

const ServiceDrawer = ({
	service,
	closing,
}: {
	service: CanvasService;
	closing: boolean;
}) => {
	const close = useCloseService();
	const drawerRef = useRef<HTMLDivElement>(null);
	const [ratio, setRatio] = useState<number | null>(
		() => Number(localStorage.getItem(RATIO_KEY)) || null,
	);

	useEffect(() => {
		// After creating a service focus is left outside the drawer (on body or the Create button), where the aside's own handler never sees Escape.
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || closing || isDrawerStacked()) return;
			const target = e.target as HTMLElement;
			if (
				target.closest(
					"aside, [role=dialog], [role=alertdialog], [role=menu], [role=listbox], input, textarea, [contenteditable=true]",
				)
			) {
				return;
			}
			close();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	});

	const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
		const parent = drawerRef.current?.parentElement;
		if (!parent) return;
		e.preventDefault();
		const handle = e.currentTarget;
		handle.setPointerCapture(e.pointerId);
		const { right, width: parentWidth } = parent.getBoundingClientRect();
		let next = ratio;
		const onMove = (ev: PointerEvent) => {
			next = Math.min(
				Math.max((right - ev.clientX) / parentWidth, MIN_RATIO),
				MAX_RATIO,
			);
			setRatio(next);
		};
		const onUp = () => {
			handle.removeEventListener("pointermove", onMove);
			handle.removeEventListener("pointerup", onUp);
			if (next) localStorage.setItem(RATIO_KEY, String(next));
		};
		handle.addEventListener("pointermove", onMove);
		handle.addEventListener("pointerup", onUp);
	};

	return (
		<div
			ref={drawerRef}
			style={
				ratio
					? ({ "--panel-w": `${ratio * 100}%` } as CSSProperties)
					: undefined
			}
			className={cn(
				"absolute top-3 right-0 bottom-0 z-20 w-[clamp(max(45%,min(480px,70%)),var(--panel-w,60%),70%)] motion-reduce:animate-none max-lg:top-0 max-lg:w-full",
				closing
					? "pointer-events-none animate-out slide-out-to-right-full duration-250 ease-[cubic-bezier(0.4,0,1,1)] fill-mode-forwards"
					: "animate-in slide-in-from-right-full duration-350 ease-[cubic-bezier(0.22,1,0.36,1)]",
			)}
		>
			<aside
				aria-label="Service details"
				onKeyDown={(e) => {
					// Dialogs and menus are portaled, so their Escape still bubbles here through the React tree.
					if (e.key !== "Escape" || closing || isDrawerStacked()) return;
					if (!e.currentTarget.contains(e.target as Node)) return;
					close();
				}}
				className="flex h-full flex-col rounded-tl-xl border-t border-l border-border bg-background max-lg:rounded-none max-lg:border-0"
			>
				<div
					aria-hidden
					title="Drag to resize, double-click to reset"
					onPointerDown={startResize}
					onDoubleClick={() => {
						setRatio(null);
						localStorage.removeItem(RATIO_KEY);
					}}
					className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize max-lg:hidden"
				/>
				<ServiceDrawerClosingContext.Provider value={closing}>
					<Suspense fallback={<PanelSkeleton />}>
						<PanelContent key={service.id} service={service} />
					</Suspense>
				</ServiceDrawerClosingContext.Provider>
			</aside>
		</div>
	);
};

export const ServicePage = ({ service }: { service: CanvasService }) => (
	<ServiceLayoutContext.Provider value="page">
		<section
			aria-label="Service details"
			className="flex min-w-0 flex-1 flex-col bg-background"
		>
			<Suspense fallback={<PanelSkeleton />}>
				<PanelContent key={service.id} service={service} />
			</Suspense>
		</section>
	</ServiceLayoutContext.Provider>
);

export const ServiceDetails = ({ service }: { service?: CanvasService }) => {
	const [shown, setShown] = useState(service);
	if (service && service !== shown) setShown(service);

	useEffect(() => {
		if (service) return;
		const timer = setTimeout(() => setShown(undefined), CLOSE_MS);
		return () => clearTimeout(timer);
	}, [service]);

	return shown && <ServiceDrawer service={shown} closing={!service} />;
};
