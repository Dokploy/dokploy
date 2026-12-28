import { getRouteApi } from "@tanstack/react-router";
import copy from "copy-to-clipboard";
import { ArrowLeft, Link2, Search } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { SERVICE_TYPE_OPTIONS } from "~/components/shared/service-type-icon";
import { Button } from "~/components/ui/button";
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
	settings?: boolean;
	fill?: boolean;
}

interface Props {
	service: CanvasService;
	appName?: string;
	serverId?: string | null;
	composeType?: "docker-compose" | "stack";
	description?: string | null;
	sections: Section[];
	menu?: ReactNode;
}

const route = getRouteApi("/_app/project/$projectId");

export const ServicePanel = ({
	service,
	appName,
	serverId,
	composeType,
	description,
	sections,
	menu,
}: Props) => {
	const { tab } = route.useSearch();
	const navigate = route.useNavigate();
	const visible = sections.filter((s) => !s.hidden);
	const settings = visible.filter((s) => s.settings);
	const views = visible.filter((s) => !s.settings);
	const hasSource = settings.some((s) => s.id === "general");
	const settingsTab: Section = {
		id: "settings",
		label: hasSource ? "General" : "Settings",
		content: null,
	};
	const tabs = hasSource
		? [settingsTab, ...views]
		: settings.length
			? [...views, settingsTab]
			: views;
	const settingsTarget = settings.find((s) => s.id === tab)?.id;
	const current = settingsTarget
		? "settings"
		: (tabs.find((s) => s.id === tab) ?? tabs[0])?.id;

	const { drafts, register } = useDraftStore();
	const [query, setQuery] = useState("");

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
	const tabsRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const list = tabsRef.current;
		const selected = list?.querySelector<HTMLElement>('[aria-selected="true"]');
		if (!list || !selected) return;
		list.scrollLeft =
			selected.offsetLeft - (list.clientWidth - selected.offsetWidth) / 2;
	}, [current]);
	const goBack = () =>
		navigate({
			search: (prev) => ({
				...prev,
				service: undefined,
				tab: undefined,
				deployment: undefined,
				backup: undefined,
			}),
		});
	return (
		<section
			aria-label="Service details"
			className="app-service flex min-h-0 flex-1 flex-col bg-background"
		>
			<div className="px-3 sm:px-5 flex flex-col gap-3 pt-5">
				<div className="flex flex-wrap items-center gap-3">
					<Button
						variant="ghost"
						size="icon-sm"
						className="size-8 text-muted-foreground"
						aria-label="Back to all services"
						onClick={goBack}
					>
						<ArrowLeft className="size-4" />
					</Button>
					<ServiceBadge service={service} />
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
							aria-label="Copy link to this service"
							onClick={() => {
								copy(window.location.href);
								toast.success("Link copied");
							}}
						>
							<Link2 className="size-3.5" />
						</Button>
					</div>
				</div>
				{description && (
					<p className="text-[14px] text-muted-foreground">{description}</p>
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
							className="h-10 flex-none px-2.5 text-[14px] text-muted-foreground hover:text-foreground aria-selected:text-foreground aria-selected:shadow-[inset_0_-1px_0_var(--foreground)]"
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
					<SettingsPage
						sections={settings}
						drafts={drafts}
						visible={current === "settings"}
						target={settingsTarget}
						query={query}
						onQueryChange={setQuery}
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
				onOpen={(draft) => {
					// The filter may hide the section, and a hidden field can't take focus.
					flushSync(() => setQuery(""));
					return setTab(draft.sectionId);
				}}
			/>
		</section>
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
				"px-3 sm:px-5 flex min-h-0 flex-1 flex-col gap-4 pt-4 pb-6",
				fill ? "overflow-hidden" : "overflow-y-auto *:shrink-0",
			)}
		>
			{children}
		</div>
	);
};

const SettingsSection = ({ section }: { section: Section }) => (
	<section
		id={`settings-${section.id}`}
		data-settings-section={section.id}
		className="flex flex-col gap-3"
	>
		<h3 className="app-label">{section.label}</h3>
		<div className="flex flex-col gap-3">
			<DraftSection value={section.id}>{section.content}</DraftSection>
		</div>
	</section>
);

const SettingsPage = ({
	sections,
	drafts,
	visible,
	target,
	query,
	onQueryChange,
}: {
	sections: Section[];
	drafts: Draft[];
	visible: boolean;
	target?: string;
	query: string;
	onQueryChange: (query: string) => void;
}) => {
	const scrollRef = useRef<HTMLDivElement>(null);
	const [hidden, setHidden] = useState<Set<string>>(new Set());
	const firstId = sections[0]?.id;
	const [active, setActive] = useState(firstId);

	// scrollIntoView would also scroll the page's overflow-hidden ancestors.
	const scrollTo = (id: string, behavior: ScrollBehavior = "auto") => {
		const root = scrollRef.current;
		const el = document.getElementById(`settings-${id}`);
		if (!root || !el) return;
		root.scrollTo({
			top:
				el.getBoundingClientRect().top -
				root.getBoundingClientRect().top +
				root.scrollTop -
				16,
			behavior,
		});
	};

	useEffect(() => {
		if (visible && target) scrollTo(target);
	}, [visible, target]);

	useEffect(() => {
		const root = scrollRef.current;
		if (!root) return;
		const q = query.trim().toLowerCase();
		const next = new Set<string>();
		for (const el of root.querySelectorAll<HTMLElement>(
			"[data-settings-section]",
		)) {
			const id = el.dataset.settingsSection ?? "";
			const match = !q || el.textContent?.toLowerCase().includes(q);
			el.hidden = !match;
			if (!match) next.add(id);
		}
		setHidden(next);
	}, [query]);

	useEffect(() => {
		const root = scrollRef.current;
		if (!root) return;
		const onScroll = () => {
			const top = root.getBoundingClientRect().top + 24;
			let current = firstId;
			for (const el of root.querySelectorAll<HTMLElement>(
				"[data-settings-section]:not([hidden])",
			)) {
				if (el.getBoundingClientRect().top <= top)
					current = el.dataset.settingsSection;
			}
			setActive(current);
		};
		onScroll();
		root.addEventListener("scroll", onScroll, { passive: true });
		return () => root.removeEventListener("scroll", onScroll);
	}, [firstId]);

	return (
		<div className={cn("flex min-h-0 flex-1 flex-col", !visible && "hidden")}>
			<div className="px-3 sm:px-5 pt-4 pb-2">
				<label className="flex h-9 items-center gap-2 rounded-md border border-input bg-card px-3 text-muted-foreground transition-colors focus-within:border-muted-foreground/30 focus-within:text-foreground hover:border-muted-foreground/30">
					<Search className="size-3.5 shrink-0" />
					<input
						type="search"
						value={query}
						onChange={(e) => onQueryChange(e.target.value)}
						placeholder="Filter settings…"
						className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
					/>
				</label>
			</div>
			<div
				ref={scrollRef}
				className={cn(
					"@container flex min-h-0 flex-1 items-start gap-8 overflow-y-auto px-3 sm:px-5 pt-4 [mask-image:linear-gradient(to_bottom,transparent,black_24px)]",
					// Focusing an invalid field must not leave it underneath the pop-up.
					drafts.length > 0 && "scroll-pb-48",
				)}
			>
				<div
					className={cn(
						"flex min-w-0 flex-1 flex-col gap-10",
						// Room to scroll the last fields clear of the unsaved changes pop-up.
						drafts.length > 0 ? "pb-48" : "pb-12",
					)}
				>
					{sections.map((s) => (
						<SettingsSection key={s.id} section={s} />
					))}
					{hidden.size === sections.length && (
						<p className="py-10 text-center text-sm text-muted-foreground">
							No settings match "{query}".
						</p>
					)}
				</div>
				<nav
					aria-label="Settings sections"
					className="sticky top-0 hidden w-32 flex-none flex-col gap-0.5 self-start @3xl:flex"
				>
					{sections
						.filter((s) => !hidden.has(s.id))
						.map((s) => (
							<button
								key={s.id}
								type="button"
								aria-current={s.id === active ? "true" : undefined}
								onClick={() => scrollTo(s.id, "smooth")}
								className="py-1 text-left text-[14px] leading-tight text-muted-foreground transition-colors hover:text-foreground aria-current:text-foreground"
							>
								{s.label}
							</button>
						))}
				</nav>
			</div>
		</div>
	);
};
