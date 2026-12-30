import { Link, useLocation } from "@tanstack/react-router";
import {
	BookOpen,
	Boxes,
	Building2,
	ChevronRight,
	CircleHelp,
	CreditCard,
	FolderKanban,
	HardDrive,
	House,
	type LucideIcon,
	MessageCircle,
	PanelLeft,
	Plug,
	Server,
	ShieldCheck,
	Users,
	X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
	type PointerEvent,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import {
	SETTINGS_GROUPS,
	SETTINGS_SECTION_META,
} from "~/components/dashboard/settings/section-meta";
import { AccountMenu } from "~/components/layouts/account-menu";
import { SlidingPill } from "~/components/shared/sliding-pill";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { EASE_OUT } from "~/lib/motion";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useWhitelabeling } from "~/utils/hooks/use-whitelabeling";

interface NavItem {
	label: string;
	icon: LucideIcon;
	to: "/home" | "/projects" | "/services" | "/infrastructure";
	match: RegExp;
	allowed: boolean;
}

const useNavItems = (): NavItem[] => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const items: NavItem[] = [
		{
			label: "Home",
			icon: House,
			to: "/home",
			match: /^\/home$/,
			allowed: true,
		},
		{
			label: "Projects",
			icon: FolderKanban,
			to: "/projects",
			match: /^\/projects?(\/|$)/,
			allowed: true,
		},
		{
			label: "Overview",
			icon: Boxes,
			to: "/services",
			match: /^\/services$/,
			allowed: !!(
				permissions?.service.read ||
				permissions?.domain.read ||
				permissions?.deployment.read ||
				permissions?.backup.read ||
				permissions?.volumeBackup.read
			),
		},
		{
			label: "Infrastructure",
			icon: Server,
			to: "/infrastructure",
			match: /^\/infrastructure(\/|$)/,
			allowed: !!(
				permissions?.docker.read ||
				permissions?.traefikFiles.read ||
				permissions?.server.read ||
				permissions?.sandbox.read
			),
		},
	];
	return items.filter((item) => item.allowed);
};

const itemClass = (active: boolean, collapsed: boolean) =>
	cn(
		"flex flex-none items-center rounded-lg font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
		active
			? "text-sidebar-accent-foreground"
			: "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
		collapsed && "justify-center px-0!",
	);

const ItemTooltip = ({
	label,
	collapsed,
	children,
}: {
	label: string;
	collapsed: boolean;
	children: ReactNode;
}) =>
	collapsed ? (
		<TooltipProvider>
			<Tooltip>
				<TooltipTrigger asChild>{children}</TooltipTrigger>
				<TooltipContent side="right" sideOffset={8}>
					{label}
				</TooltipContent>
			</Tooltip>
		</TooltipProvider>
	) : (
		children
	);

const useSettingsSections = () => {
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	return SETTINGS_SECTION_META.filter(
		(section) =>
			!section.isEnabled ||
			section.isEnabled({
				role: auth?.role,
				isCloud: !!isCloud,
				permissions,
			}),
	);
};

type SidebarGroup = Exclude<(typeof SETTINGS_GROUPS)[number], "Account">;

// Account pages live in the profile menu instead.
const SIDEBAR_GROUPS = SETTINGS_GROUPS.filter(
	(group): group is SidebarGroup => group !== "Account",
);

const GROUP_ICONS: Record<SidebarGroup, LucideIcon> = {
	Organization: Users,
	Integrations: Plug,
	Security: ShieldCheck,
	Instance: HardDrive,
	Billing: CreditCard,
	Enterprise: Building2,
};

interface SettingsGroupsProps {
	sections: ReturnType<typeof useSettingsSections>;
	pathname: string;
	collapsed: boolean;
	hover: ReturnType<typeof useHoveredGroup>;
	onNavigate?: () => void;
}

interface SectionLinkProps {
	section: SettingsGroupsProps["sections"][number];
	current: boolean;
	onClick?: () => void;
}

const SectionLink = ({ section, current, onClick }: SectionLinkProps) => (
	<Link
		to="/settings/$section"
		params={{ section: section.key }}
		onClick={onClick}
		aria-current={current ? "page" : undefined}
		className={cn(itemClass(current, false), "h-8 rounded-md px-2 text-[13px]")}
	>
		<span className="flex-1 truncate">{section.label}</span>
	</Link>
);

const CLOSE_DELAY_MS = 150;

const CollapsedSettingsGroups = ({
	sections,
	activeKey,
}: {
	sections: SettingsGroupsProps["sections"];
	activeKey?: string;
}) => {
	const [openGroup, setOpenGroup] = useState<SidebarGroup>();
	const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
		undefined,
	);
	const openedByKeyboard = useRef(false);
	const activeGroup = sections.find((s) => s.key === activeKey)?.group;

	useEffect(() => () => clearTimeout(closeTimer.current), []);

	const show = (group: SidebarGroup, byKeyboard = false) => {
		clearTimeout(closeTimer.current);
		openedByKeyboard.current = byKeyboard;
		setOpenGroup(group);
	};
	const close = () => {
		clearTimeout(closeTimer.current);
		setOpenGroup(undefined);
	};
	// Leaves time to cross the gap between the icon and the menu.
	const closeSoon = () => {
		clearTimeout(closeTimer.current);
		closeTimer.current = setTimeout(close, CLOSE_DELAY_MS);
	};
	// Hovering must not take the focus away from what the user is typing in.
	const keepFocus = (event: Event) => {
		if (!openedByKeyboard.current) event.preventDefault();
	};

	return SIDEBAR_GROUPS.map((group) => {
		const items = sections.filter((section) => section.group === group);
		if (items.length === 0) return null;
		const Icon = GROUP_ICONS[group];
		const active = activeGroup === group;
		return (
			<Popover
				key={group}
				open={openGroup === group}
				onOpenChange={(open) => !open && close()}
			>
				<PopoverTrigger
					aria-label={group}
					data-pill={active}
					onPointerEnter={(event) =>
						event.pointerType === "mouse" && show(group)
					}
					onPointerLeave={(event) =>
						event.pointerType === "mouse" && closeSoon()
					}
					onClick={(event) => {
						// The default would close the menu that hovering just opened.
						event.preventDefault();
						show(group, event.detail === 0);
					}}
					className={cn(
						itemClass(active, true),
						"h-10 text-sm",
						openGroup === group && !active && "bg-sidebar-accent",
					)}
				>
					<Icon className="size-4 flex-none text-sidebar-foreground" />
				</PopoverTrigger>
				<PopoverContent
					side="right"
					align="start"
					sideOffset={8}
					collisionPadding={8}
					aria-label={group}
					onOpenAutoFocus={(event) => {
						event.preventDefault();
						if (!openedByKeyboard.current) return;
						(event.currentTarget as HTMLElement).querySelector("a")?.focus();
					}}
					onCloseAutoFocus={keepFocus}
					onPointerEnter={() => clearTimeout(closeTimer.current)}
					onPointerLeave={(event) =>
						event.pointerType === "mouse" && closeSoon()
					}
					className="w-48 gap-0.5 p-1.5"
				>
					<span className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">
						{group}
					</span>
					{items.map((section) => (
						<SectionLink
							key={section.key}
							section={section}
							current={section.key === activeKey}
							onClick={close}
						/>
					))}
				</PopoverContent>
			</Popover>
		);
	});
};

const HOVER_REST_MS = 80;
const HOVER_LEAVE_MS = 200;
const HOVER_MIN_MOVE = 6;

/** Opens a settings group while the mouse rests on it. */
const useHoveredGroup = () => {
	const [group, setGroup] = useState<SidebarGroup>();
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const switchedAt = useRef<{ x: number; y: number } | undefined>(undefined);
	const dismissed = useRef<SidebarGroup | undefined>(undefined);

	useEffect(() => () => clearTimeout(timer.current), []);

	return {
		group,
		onMove: (event: PointerEvent, next: SidebarGroup, isOpen: boolean) => {
			if (event.pointerType !== "mouse") return;
			clearTimeout(timer.current);
			if (dismissed.current !== next) dismissed.current = undefined;
			if (isOpen || dismissed.current) return;
			const { clientX: x, clientY: y } = event;
			if (switchedAt.current) return;
			timer.current = setTimeout(() => {
				switchedAt.current = { x, y };
				setGroup(next);
			}, HOVER_REST_MS);
		},
		onRowLeave: () => clearTimeout(timer.current),
		// Closing the previous group slides other rows under a mouse that hasn't moved; those must not open.
		onSidebarMove: ({ clientX, clientY }: PointerEvent) => {
			const last = switchedAt.current;
			if (!last) return;
			if (Math.hypot(clientX - last.x, clientY - last.y) >= HOVER_MIN_MOVE) {
				switchedAt.current = undefined;
			}
		},
		onSidebarEnter: () => clearTimeout(timer.current),
		onSidebarLeave: () => {
			clearTimeout(timer.current);
			timer.current = setTimeout(() => {
				switchedAt.current = undefined;
				dismissed.current = undefined;
				setGroup(undefined);
			}, HOVER_LEAVE_MS);
		},
		/** After a click, which decides on its own what stays open. */
		reset: (closed?: SidebarGroup) => {
			clearTimeout(timer.current);
			dismissed.current = closed;
			setGroup(undefined);
		},
	};
};

const SettingsGroups = ({
	sections,
	pathname,
	collapsed,
	hover,
	onNavigate,
}: SettingsGroupsProps) => {
	const activeKey = pathname.startsWith("/settings/")
		? pathname.split("/")[2]
		: undefined;
	const activeGroup = sections.find((s) => s.key === activeKey)?.group;
	const [openGroup, setOpenGroup] = useState<string | undefined>(activeGroup);

	useEffect(() => {
		if (activeGroup) setOpenGroup(activeGroup);
	}, [activeGroup]);

	const reducedMotion = useReducedMotion();

	if (collapsed) {
		return (
			<CollapsedSettingsGroups sections={sections} activeKey={activeKey} />
		);
	}

	return SIDEBAR_GROUPS.map((group) => {
		const items = sections.filter((section) => section.group === group);
		if (items.length === 0) return null;
		const Icon = GROUP_ICONS[group];
		const open = (hover.group ?? openGroup) === group;
		const active = activeGroup === group;
		return (
			<div key={group} className="flex flex-none flex-col">
				<button
					type="button"
					aria-label={group}
					aria-expanded={open}
					data-pill={active && !open}
					onPointerMove={(event) => hover.onMove(event, group, open)}
					onPointerLeave={hover.onRowLeave}
					onClick={() => {
						// A group that is only open because of the mouse stays open once clicked.
						const closing = open && openGroup === group;
						hover.reset(closing ? group : undefined);
						setOpenGroup(closing ? undefined : group);
					}}
					className={cn(
						itemClass(active && !open, false),
						"h-10 gap-2 px-2 text-left text-sm",
						active && "text-sidebar-accent-foreground",
					)}
				>
					<Icon className="size-4 flex-none text-sidebar-foreground" />
					<span className="flex-1 truncate">{group}</span>
					<ChevronRight
						aria-hidden
						className={cn(
							"size-3.5 flex-none transition-transform",
							open && "rotate-90",
						)}
					/>
				</button>
				<AnimatePresence initial={false}>
					{open && (
						<motion.div
							initial={{ height: 0, opacity: 0 }}
							animate={{ height: "auto", opacity: 1 }}
							exit={{ height: 0, opacity: 0 }}
							transition={{
								duration: reducedMotion ? 0 : 0.26,
								ease: EASE_OUT,
							}}
							className="overflow-hidden"
						>
							<div className="mt-1 ml-4 flex flex-col gap-0.5 border-l border-sidebar-border pl-2">
								{items.map((section) => (
									<SectionLink
										key={section.key}
										section={section}
										current={section.key === activeKey}
										onClick={onNavigate}
									/>
								))}
							</div>
						</motion.div>
					)}
				</AnimatePresence>
			</div>
		);
	});
};

const FOOTER_LINK = cn(
	itemClass(true, false),
	"h-8 min-w-0 justify-center gap-2 bg-sidebar-accent px-2 text-xs",
);

const SupportChatButton = ({
	collapsed,
	onOpen,
}: {
	collapsed: boolean;
	onOpen?: () => void;
}) => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: hasChatSupport } = api.stripe.hasChatSupport.useQuery(
		undefined,
		{ enabled: isCloud === true, refetchOnWindowFocus: false },
	);
	if (!hasChatSupport) return null;

	return (
		<button
			type="button"
			aria-label="Support chat"
			title={collapsed ? "Support chat" : undefined}
			onClick={() => {
				onOpen?.();
				window.HubSpotConversations?.widget.open();
			}}
			className={cn(FOOTER_LINK, collapsed ? "px-0!" : "col-span-2")}
		>
			<MessageCircle className="size-3.5 flex-none" />
			{!collapsed && <span className="truncate">Support chat</span>}
		</button>
	);
};

const FOOTER_BUTTON =
	"flex flex-none items-center justify-center rounded-lg border border-input text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground";

interface Props {
	collapsed?: boolean;
	onToggle?: () => void;
	onNavigate?: () => void;
	onClose?: () => void;
}

export const SidebarContent = ({
	collapsed = false,
	onToggle,
	onNavigate,
	onClose,
}: Props) => {
	const items = useNavItems();
	const sections = useSettingsSections();
	const settingsSections = sections.filter((section) =>
		SIDEBAR_GROUPS.some((group) => group === section.group),
	);
	const hover = useHoveredGroup();
	const { config: whitelabeling } = useWhitelabeling();
	const { data: version } = api.settings.getDokployVersion.useQuery();
	const pathname = useLocation({ select: (location) => location.pathname });

	const footerLinks = [
		{
			label: "Support",
			icon: CircleHelp,
			href: whitelabeling?.supportUrl || "https://discord.gg/2tBnJ3jDJc",
		},
		{
			label: "Docs",
			icon: BookOpen,
			href: whitelabeling?.docsUrl || "https://docs.dokploy.com",
		},
	];

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-4 px-4 py-4 text-sidebar-foreground">
			<nav
				aria-label="Primary"
				onPointerMoveCapture={hover.onSidebarMove}
				onPointerEnter={hover.onSidebarEnter}
				onPointerLeave={hover.onSidebarLeave}
				className="relative isolate flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto"
			>
				<SlidingPill className="rounded-lg bg-sidebar-accent" />
				{items.map((item) => {
					const active = item.match.test(pathname);
					return (
						<ItemTooltip
							key={item.label}
							label={item.label}
							collapsed={collapsed}
						>
							<Link
								to={item.to}
								onClick={onNavigate}
								aria-current={active ? "page" : undefined}
								aria-label={item.label}
								className={cn(
									itemClass(active, collapsed),
									"h-10 gap-2 px-2 text-sm",
								)}
							>
								<item.icon className="size-4 flex-none text-sidebar-foreground" />
								{!collapsed && <span className="truncate">{item.label}</span>}
							</Link>
						</ItemTooltip>
					);
				})}
				{settingsSections.length > 0 &&
					(collapsed ? (
						<div
							aria-hidden
							className="my-2 h-px flex-none bg-sidebar-border"
						/>
					) : (
						<span className="flex-none px-2 pt-4 pb-1 text-xs text-muted-foreground/70">
							Settings
						</span>
					))}
				<SettingsGroups
					sections={settingsSections}
					pathname={pathname}
					collapsed={collapsed}
					hover={hover}
					onNavigate={onNavigate}
				/>
			</nav>

			<div
				className={cn(
					"grid flex-none gap-1",
					collapsed ? "grid-cols-1" : "grid-cols-2",
				)}
			>
				<SupportChatButton collapsed={collapsed} onOpen={onNavigate} />
				{footerLinks.map((link) => (
					<ItemTooltip
						key={link.label}
						label={link.label}
						collapsed={collapsed}
					>
						<a
							href={link.href}
							target="_blank"
							rel="noreferrer"
							aria-label={link.label}
							className={cn(FOOTER_LINK, collapsed && "px-0!")}
						>
							<link.icon className="size-3.5 flex-none" />
							{!collapsed && <span className="truncate">{link.label}</span>}
						</a>
					</ItemTooltip>
				))}
			</div>

			<div className="-mx-4 flex-none border-t border-sidebar-border px-4 pt-3">
				<div className={cn("flex items-center gap-2", collapsed && "flex-col")}>
					<AccountMenu collapsed={collapsed} onNavigate={onNavigate} />
					{onToggle && (
						<button
							type="button"
							aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
							title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
							aria-expanded={!collapsed}
							onClick={onToggle}
							className={cn(FOOTER_BUTTON, collapsed ? "size-8" : "size-10")}
						>
							<PanelLeft className="size-4" />
						</button>
					)}
					{onClose && (
						<button
							type="button"
							aria-label="Close menu"
							onClick={onClose}
							className={cn(FOOTER_BUTTON, "size-10")}
						>
							<X className="size-4" />
						</button>
					)}
				</div>
				{!collapsed && (
					<div
						className={cn(
							"mt-3 flex h-4 items-center gap-3 px-1 text-[11px] text-muted-foreground/80",
							whitelabeling?.footerText ? "justify-between" : "justify-center",
						)}
					>
						{whitelabeling?.footerText && (
							<p title={whitelabeling.footerText} className="min-w-0 truncate">
								{whitelabeling.footerText}
							</p>
						)}
						{version && (
							<p className="flex-none tabular-nums">
								{whitelabeling?.footerText ? version : `Version ${version}`}
							</p>
						)}
					</div>
				)}
			</div>
		</div>
	);
};
