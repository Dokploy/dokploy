import { getRouteApi } from "@tanstack/react-router";
import copy from "copy-to-clipboard";
import { Link2, Search, X } from "lucide-react";
import {
	type CSSProperties,
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	useEffect,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { SERVICE_TYPE_OPTIONS } from "~/components/shared/service-type-icon";
import { Button } from "~/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { useSoloCard } from "~/hooks/use-solo-card";
import { cn } from "~/lib/utils";
import type { Draft } from "./save-drafts";
import { ServiceActions } from "./service-actions";
import { ServiceBadge } from "./service-badge";
import { ServiceStatus } from "./service-status";
import type { CanvasService } from "./services";
import {
	DraftDot,
	DraftProvider,
	DraftSection,
	UnsavedChanges,
	useDraftStore,
} from "./settings-drafts";

export interface Section {
	id: string;
	label: string;
	content: ReactNode;
	hidden?: boolean;
	fill?: boolean;
}

export interface SettingsItem {
	/** Also a valid `tab` in the URL: opens the page and scrolls to the item. */
	id: string;
	label: string;
	/** Other words people search for. */
	keywords?: string;
	content: ReactNode;
	hidden?: boolean;
}

export interface SettingsPageConfig {
	id: string;
	label: string;
	items: SettingsItem[];
}

interface Props {
	service: CanvasService;
	appName?: string;
	serverId?: string | null;
	composeType?: "docker-compose" | "stack";
	description?: string | null;
	sections: Section[];
	settings: SettingsPageConfig[];
	menu?: ReactNode;
}

const route = getRouteApi("/_app/project/$projectId");

const isDrawerStacked = () => "drawerStacked" in document.body.dataset;

const WIDTH_KEY = "service-panel-width";
const MIN_WIDTH = 480;

export const ServicePanel = ({
	service,
	appName,
	serverId,
	composeType,
	description,
	sections,
	settings,
	menu,
}: Props) => {
	const { tab } = route.useSearch();
	const navigate = route.useNavigate();
	const pages = settings
		.map((page) => ({ ...page, items: page.items.filter((i) => !i.hidden) }))
		.filter((page) => page.items.length > 0);
	const tabs = [
		...sections.filter((s) => !s.hidden),
		...(pages.length
			? [{ id: "settings", label: "Settings", content: null }]
			: []),
	];
	const settingsPage =
		pages.find((p) => p.id === tab) ??
		pages.find((p) => p.items.some((i) => i.id === tab));
	const current = settingsPage
		? "settings"
		: (tabs.find((s) => s.id === tab) ?? tabs[0])?.id;
	const { drafts, register } = useDraftStore();

	const setTab = (id?: string) =>
		navigate({
			search: (prev) => ({
				...prev,
				tab: id,
				deployment: undefined,
				backup: undefined,
			}),
			replace: true,
		});
	const [closing, setClosing] = useState(false);
	const [width, setWidth] = useState<number | null>(() => {
		const saved =
			typeof window === "undefined"
				? 0
				: Number(localStorage.getItem(WIDTH_KEY));
		return saved >= MIN_WIDTH ? saved : null;
	});
	const tabsRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const list = tabsRef.current;
		const selected = list?.querySelector<HTMLElement>('[aria-selected="true"]');
		if (!list || !selected) return;
		list.scrollLeft =
			selected.offsetLeft - (list.clientWidth - selected.offsetWidth) / 2;
	}, [current]);
	const unmount = () =>
		navigate({
			search: (prev) => ({
				...prev,
				service: undefined,
				tab: undefined,
				deployment: undefined,
				backup: undefined,
			}),
		});
	const close = () => {
		// motion-reduce disables the exit animation, so animationend would never fire. With unsaved
		// edits the panel has to stay in place while the leave dialog is open.
		if (
			drafts.length > 0 ||
			window.matchMedia("(prefers-reduced-motion: reduce)").matches
		) {
			unmount();
			return;
		}
		setClosing(true);
	};

	useEffect(() => {
		// After creating a service focus is left outside the drawer (on body or the Create button), where the aside's own handler never sees Escape.
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || isDrawerStacked()) return;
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
		const parent = e.currentTarget.parentElement?.parentElement;
		if (!parent) return;
		e.preventDefault();
		const handle = e.currentTarget;
		handle.setPointerCapture(e.pointerId);
		const { right, width: parentWidth } = parent.getBoundingClientRect();
		let next = width;
		const onMove = (ev: PointerEvent) => {
			next = Math.round(
				Math.min(Math.max(right - ev.clientX, MIN_WIDTH), parentWidth - 120),
			);
			setWidth(next);
		};
		const onUp = () => {
			handle.removeEventListener("pointermove", onMove);
			handle.removeEventListener("pointerup", onUp);
			if (next) localStorage.setItem(WIDTH_KEY, String(next));
		};
		handle.addEventListener("pointermove", onMove);
		handle.addEventListener("pointerup", onUp);
	};

	return (
		<aside
			aria-label="Service details"
			style={
				width ? ({ "--panel-w": `${width}px` } as CSSProperties) : undefined
			}
			onKeyDown={(e) => {
				// Dialogs and menus are portaled, so their Escape still bubbles here through the React tree.
				if (e.key !== "Escape" || isDrawerStacked()) return;
				if (!e.currentTarget.contains(e.target as Node)) return;
				close();
			}}
			onAnimationEnd={(e) => {
				if (closing && e.target === e.currentTarget) unmount();
			}}
			className={cn(
				"app-stackable absolute inset-y-0 right-0 z-20 flex w-[var(--panel-w,max(60%,480px))] max-w-full flex-col border-l border-border bg-background shadow-[-24px_0_60px_rgba(0,0,0,0.1)] dark:shadow-[-24px_0_60px_rgba(0,0,0,0.45)] max-md:w-full motion-reduce:animate-none",
				closing
					? "animate-out slide-out-to-right-full duration-200 ease-in fill-mode-forwards"
					: "animate-in fade-in-0 slide-in-from-right-12 duration-300 ease-out",
			)}
		>
			<div
				aria-hidden
				title="Drag to resize, double-click to reset"
				onPointerDown={startResize}
				onDoubleClick={() => {
					setWidth(null);
					localStorage.removeItem(WIDTH_KEY);
				}}
				className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize transition-colors hover:bg-foreground/10 max-md:hidden"
			/>
			<div className="flex flex-col gap-3 px-[22px] pt-5">
				<div className="flex flex-wrap items-center gap-3">
					<ServiceBadge service={service} className="size-9" />
					<div className="flex min-w-0 flex-1 basis-40 flex-col">
						<span className="flex items-center gap-2">
							<span className="truncate text-base font-semibold tracking-[-0.01em]">
								{service.name}
							</span>
							<ServiceStatus
								status={service.status}
								className="text-xs text-muted-foreground"
							/>
						</span>
						<span className="truncate text-xs text-muted-foreground">
							{[
								SERVICE_TYPE_OPTIONS.find((o) => o.value === service.type)
									?.label,
								appName,
								service.serverName ?? "Dokploy server",
							]
								.filter(Boolean)
								.join(" · ")}
						</span>
					</div>
					<div className="flex shrink-0 items-center gap-1">
						{menu}
						<ServiceActions
							service={service}
							appName={appName}
							serverId={serverId}
							composeType={composeType}
						/>
						<span aria-hidden className="mx-1 h-5 w-px bg-border" />
						<Button
							variant="ghost"
							size="icon-sm"
							className="size-8 text-muted-foreground"
							aria-label="Copy link to this panel"
							onClick={() => {
								copy(window.location.href);
								toast.success("Link copied");
							}}
						>
							<Link2 className="size-3.5" />
						</Button>
						<Button
							variant="ghost"
							size="icon-sm"
							className="size-8 text-muted-foreground"
							aria-label="Close panel"
							onClick={close}
						>
							<X className="size-4" />
						</Button>
					</div>
				</div>
				{description && (
					<p className="text-[13px] text-muted-foreground">{description}</p>
				)}
				<div
					ref={tabsRef}
					role="tablist"
					className="no-scrollbar relative flex gap-0.5 overflow-x-auto border-b border-border"
				>
					{tabs.map((s) => (
						<button
							key={s.id}
							type="button"
							role="tab"
							aria-selected={s.id === current}
							onClick={() => setTab(s.id)}
							className="h-10 flex-none px-2.5 text-[13px] text-muted-foreground hover:text-foreground aria-selected:text-foreground aria-selected:shadow-[inset_0_-1px_0_var(--foreground)]"
						>
							{s.label}
							{s.id === "settings" && drafts.length > 0 && (
								<>
									<DraftDot className="ml-1.5 align-middle" />
									<span className="sr-only">, unsaved changes</span>
								</>
							)}
						</button>
					))}
				</div>
			</div>
			{/* Stays mounted while it holds unsaved edits, so looking at the logs doesn't lose them. */}
			{(current === "settings" || drafts.length > 0) && (
				<DraftProvider value={register}>
					<SettingsView
						pages={pages}
						drafts={drafts}
						visible={current === "settings"}
						pageId={settingsPage?.id}
						target={tab}
						onNavigate={setTab}
					/>
				</DraftProvider>
			)}
			{current !== "settings" && (
				<TabContent
					key={current}
					fill={tabs.find((s) => s.id === current)?.fill}
				>
					{tabs.find((s) => s.id === current)?.content}
				</TabContent>
			)}
			<UnsavedChanges
				drafts={drafts}
				visible={current === "settings"}
				onOpen={(draft) => setTab(draft.sectionId)}
			/>
		</aside>
	);
};

const TabContent = ({
	children,
	fill,
}: {
	children: ReactNode;
	fill?: boolean;
}) => {
	const ref = useSoloCard();
	return (
		<div
			ref={ref}
			className={cn(
				"flex min-h-0 flex-1 flex-col gap-4 px-[22px] pt-4 pb-6",
				fill ? "overflow-hidden" : "overflow-y-auto *:shrink-0",
			)}
		>
			{children}
		</div>
	);
};

const SettingsView = ({
	pages,
	drafts,
	visible,
	pageId,
	target,
	onNavigate,
}: {
	pages: SettingsPageConfig[];
	drafts: Draft[];
	visible: boolean;
	pageId?: string;
	target?: string;
	onNavigate: (id: string) => void;
}) => {
	const scrollRef = useRef<HTMLDivElement>(null);
	const [query, setQuery] = useState("");
	// Other tabs replace `tab` in the URL, so remember where the user was.
	const [lastPage, setLastPage] = useState(pageId);
	useEffect(() => {
		if (pageId) setLastPage(pageId);
	}, [pageId]);
	const active =
		pages.find((p) => p.id === (pageId ?? lastPage)) ??
		(pages[0] as (typeof pages)[number]);
	const hasDraft = (page: SettingsPageConfig) =>
		page.items.some((i) => drafts.some((d) => d.sectionId === i.id));

	useEffect(() => {
		const root = scrollRef.current;
		if (!root || !visible) return;
		const el = document.getElementById(`settings-${target}`);
		// scrollIntoView would also scroll the panel's overflow-hidden ancestors.
		root.scrollTo({
			top:
				el && target !== active.id
					? el.getBoundingClientRect().top -
						root.getBoundingClientRect().top +
						root.scrollTop -
						16
					: 0,
		});
	}, [target, visible, active.id]);

	const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const matches = words.length
		? pages.flatMap((page) =>
				page.items
					.filter((item) => {
						const text =
							`${page.label} ${item.label} ${item.keywords ?? ""}`.toLowerCase();
						return words.every((word) => text.includes(word));
					})
					.map((item) => ({ page, item })),
			)
		: null;
	const open = (id: string) => {
		setQuery("");
		onNavigate(id);
	};
	const linkClass =
		"flex min-h-8 w-full items-center rounded-md px-2.5 py-1 text-left text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground";

	return (
		<div className={cn("@container flex min-h-0 flex-1", !visible && "hidden")}>
			<div className="flex min-h-0 min-w-0 flex-1 flex-col @2xl:flex-row">
				<div className="flex flex-none flex-col gap-2 px-[22px] pt-4 @2xl:w-56 @2xl:overflow-y-auto @2xl:pr-3 @2xl:pb-6">
					<div className="flex gap-2">
						<Select value={active.id} onValueChange={open}>
							<SelectTrigger
								aria-label="Settings page"
								className="h-9 flex-1 @2xl:hidden"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{pages.map((page) => (
									<SelectItem key={page.id} value={page.id}>
										{page.label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						<label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-input px-2.5 text-muted-foreground transition-colors focus-within:border-muted-foreground hover:border-muted-foreground/30">
							<Search className="size-3.5 shrink-0" />
							<input
								type="search"
								aria-label="Find a setting"
								value={query}
								onChange={(e) => setQuery(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter" && matches?.[0]) {
										open(matches[0].item.id);
									}
									if (e.key === "Escape" && query) {
										e.stopPropagation();
										setQuery("");
									}
								}}
								placeholder="Find a setting"
								className="h-full w-full min-w-0 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
							/>
						</label>
					</div>
					{matches ? (
						<ul
							aria-label="Matching settings"
							className="flex flex-col gap-0.5"
						>
							{matches.map(({ page, item }) => (
								<li key={item.id}>
									<button
										type="button"
										onClick={() => open(item.id)}
										className={cn(linkClass, "flex-col items-start")}
									>
										<span className="text-foreground">{item.label}</span>
										{page.label !== item.label && (
											<span className="text-xs">{page.label}</span>
										)}
									</button>
								</li>
							))}
							{matches.length === 0 && (
								<li className="px-2.5 py-2 text-[13px] text-muted-foreground">
									No setting matches "{query}".
								</li>
							)}
						</ul>
					) : (
						<nav
							aria-label="Settings pages"
							className="hidden flex-col gap-0.5 @2xl:flex"
						>
							{pages.map((page) => (
								<button
									key={page.id}
									type="button"
									aria-current={page.id === active.id ? "page" : undefined}
									onClick={() => open(page.id)}
									className={linkClass}
								>
									{page.label}
									{hasDraft(page) && <DraftDot className="ml-1.5" />}
								</button>
							))}
						</nav>
					)}
				</div>
				<div
					ref={scrollRef}
					className={cn(
						"min-h-0 min-w-0 flex-1 overflow-y-auto px-[22px] pt-4 @2xl:pl-3",
						// Focusing an invalid field must not leave it underneath the pop-up.
						drafts.length > 0 && "scroll-pb-48",
						// Room to scroll the last fields clear of the unsaved changes pop-up.
						drafts.length > 0 ? "pb-48" : "pb-10",
					)}
				>
					{pages
						.filter((page) => page.id === active.id || hasDraft(page))
						.map((page) => (
							<div
								key={page.id}
								className={cn(
									"flex max-w-4xl flex-col gap-4",
									page.id !== active.id && "hidden",
								)}
							>
								{page.items.map((item) => (
									<section
										key={item.id}
										id={`settings-${item.id}`}
										aria-label={item.label}
										data-settings-section={item.id}
										className="flex flex-col gap-3 empty:hidden"
									>
										<DraftSection value={item.id}>{item.content}</DraftSection>
									</section>
								))}
							</div>
						))}
				</div>
			</div>
		</div>
	);
};
