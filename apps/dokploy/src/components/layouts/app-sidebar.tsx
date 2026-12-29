import { Link, useLocation } from "@tanstack/react-router";
import {
	Boxes,
	Building2,
	ChevronRight,
	CreditCard,
	FolderKanban,
	type LucideIcon,
	MessageCircle,
	Plug,
	Server,
	ShieldCheck,
	SlidersHorizontal,
	User,
	Users,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
	SETTINGS_GROUPS,
	SETTINGS_SECTION_META,
} from "~/components/dashboard/settings/section-meta";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "~/components/ui/collapsible";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { InvitationsBell } from "./invitations-bell";
import { OrgSwitcher } from "./org-switcher";
import { UserMenu } from "./user-menu";

const SETTINGS_GROUP_ICONS: Record<
	(typeof SETTINGS_GROUPS)[number],
	LucideIcon
> = {
	Account: User,
	Organization: Users,
	Integrations: Plug,
	Security: ShieldCheck,
	Platform: SlidersHorizontal,
	Billing: CreditCard,
	Enterprise: Building2,
};

const itemProps = (active: boolean, collapsed: boolean) => ({
	"data-active": active || undefined,
	"aria-current": active ? ("page" as const) : undefined,
	className: cn(
		"flex h-8 flex-none items-center gap-2.5 rounded-md px-2 text-[14px] font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
		active && "bg-sidebar-accent text-sidebar-accent-foreground",
		collapsed && "justify-center px-0",
	),
});

const ItemLabel = ({
	icon: Icon,
	label,
	collapsed,
}: {
	icon: LucideIcon;
	label: string;
	collapsed: boolean;
}) => (
	<>
		<Icon className="size-4 flex-none" aria-hidden />
		<span className={collapsed ? "sr-only" : "truncate"}>{label}</span>
	</>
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
		<Tooltip>
			<TooltipTrigger asChild>{children}</TooltipTrigger>
			<TooltipContent side="right" sideOffset={6}>
				{label}
			</TooltipContent>
		</Tooltip>
	) : (
		children
	);

const Group = ({
	label,
	collapsed,
	children,
}: {
	label: string;
	collapsed: boolean;
	children: ReactNode;
}) => (
	<div className="flex flex-none flex-col gap-0.5">
		{collapsed ? (
			<span aria-hidden className="mx-2 mb-1.5 h-px bg-sidebar-border" />
		) : (
			<span className="app-label px-2 pb-1.5 text-muted-foreground/70">
				{label}
			</span>
		)}
		{children}
	</div>
);

const WorkspaceItems = ({ collapsed }: { collapsed: boolean }) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const pathname = useLocation({ select: (l) => l.pathname });
	const canSeeServices =
		permissions?.service.read ||
		permissions?.deployment.read ||
		permissions?.domain.read ||
		permissions?.backup.read ||
		permissions?.volumeBackup.read;

	return (
		<>
			<ItemTooltip label="Projects" collapsed={collapsed}>
				<Link
					to="/projects"
					{...itemProps(pathname.startsWith("/project"), collapsed)}
				>
					<ItemLabel
						icon={FolderKanban}
						label="Projects"
						collapsed={collapsed}
					/>
				</Link>
			</ItemTooltip>
			{canSeeServices && (
				<ItemTooltip label="Services" collapsed={collapsed}>
					<Link
						to="/services"
						{...itemProps(pathname.startsWith("/services"), collapsed)}
					>
						<ItemLabel icon={Boxes} label="Services" collapsed={collapsed} />
					</Link>
				</ItemTooltip>
			)}
		</>
	);
};

const SettingsGroups = ({ collapsed }: { collapsed: boolean }) => {
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const activeKey = useLocation({
		select: (l) => {
			const [root, key] = l.pathname.split("/").filter(Boolean);
			return root === "settings" ? key : undefined;
		},
	});
	const activeGroup = SETTINGS_SECTION_META.find(
		(section) => section.key === activeKey,
	)?.group;
	const [openGroup, setOpenGroup] = useState(activeGroup);
	const [previousGroup, setPreviousGroup] = useState(activeGroup);
	if (activeGroup !== previousGroup) {
		setPreviousGroup(activeGroup);
		setOpenGroup(activeGroup);
	}

	const sections = SETTINGS_SECTION_META.filter(
		(section) =>
			!section.isEnabled ||
			section.isEnabled({ role: auth?.role, isCloud: !!isCloud, permissions }),
	);

	return (
		<Group label="Settings" collapsed={collapsed}>
			{SETTINGS_GROUPS.map((group) => {
				const items = sections.filter((section) => section.group === group);
				if (items.length === 0) return null;
				const icon = SETTINGS_GROUP_ICONS[group];

				if (collapsed) {
					return (
						<DropdownMenu key={group}>
							<DropdownMenuTrigger
								title={group}
								className={itemProps(group === activeGroup, true).className}
							>
								<ItemLabel icon={icon} label={group} collapsed />
							</DropdownMenuTrigger>
							<DropdownMenuContent side="right" align="start" className="w-48">
								<DropdownMenuLabel className="app-label">
									{group}
								</DropdownMenuLabel>
								{items.map((section) => (
									<DropdownMenuItem key={section.key} asChild>
										<Link
											to="/settings/$section"
											params={{ section: section.key }}
										>
											{section.label}
										</Link>
									</DropdownMenuItem>
								))}
							</DropdownMenuContent>
						</DropdownMenu>
					);
				}

				const open = group === openGroup;
				return (
					<Collapsible
						key={group}
						open={open}
						onOpenChange={(next) => setOpenGroup(next ? group : undefined)}
					>
						<CollapsibleTrigger
							className={cn(
								itemProps(false, false).className,
								"w-full",
								group === activeGroup && "text-sidebar-accent-foreground",
							)}
						>
							<ItemLabel icon={icon} label={group} collapsed={false} />
							<ChevronRight
								className={cn(
									"ml-auto size-3.5 flex-none text-muted-foreground/70 transition-transform duration-200 motion-reduce:transition-none",
									open && "rotate-90",
								)}
								aria-hidden
							/>
						</CollapsibleTrigger>
						<CollapsibleContent className="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down motion-reduce:animate-none!">
							<div className="ml-4 flex flex-col gap-0.5 border-l border-sidebar-border py-0.5 pl-2">
								{items.map((section) => (
									<Link
										key={section.key}
										to="/settings/$section"
										params={{ section: section.key }}
										{...itemProps(section.key === activeKey, false)}
									>
										<span className="truncate">{section.label}</span>
									</Link>
								))}
							</div>
						</CollapsibleContent>
					</Collapsible>
				);
			})}
		</Group>
	);
};

const SupportChatItem = ({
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
		<ItemTooltip label="Support chat" collapsed={collapsed}>
			<button
				type="button"
				onClick={() => {
					onOpen?.();
					window.HubSpotConversations?.widget.open();
				}}
				className={cn(itemProps(false, collapsed).className, "mb-1 w-full")}
			>
				<ItemLabel
					icon={MessageCircle}
					label="Support chat"
					collapsed={collapsed}
				/>
			</button>
		</ItemTooltip>
	);
};

const SidebarContent = ({
	collapsed,
	onOpenChat,
}: {
	collapsed: boolean;
	onOpenChat?: () => void;
}) => {
	const navRef = useRef<HTMLElement>(null);
	const pathname = useLocation({ select: (l) => l.pathname });
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canSeeInfrastructure = !!(
		permissions?.docker.read ||
		permissions?.traefikFiles.read ||
		permissions?.server.read ||
		permissions?.sandbox.read
	);

	useEffect(() => {
		navRef.current
			?.querySelector("[data-active]")
			?.scrollIntoView({ block: "nearest" });
	}, [pathname, permissions]);

	return (
		<>
			<div className="flex h-13 flex-none items-center gap-1 px-2">
				<OrgSwitcher collapsed={collapsed} />
				{!collapsed && <InvitationsBell />}
			</div>
			{collapsed && (
				<div className="flex flex-none justify-center pt-2">
					<InvitationsBell />
				</div>
			)}
			<nav
				ref={navRef}
				aria-label="Primary"
				className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-2 pt-2 pb-4"
			>
				<Group label="Workspace" collapsed={collapsed}>
					<WorkspaceItems collapsed={collapsed} />
					{canSeeInfrastructure && (
						<ItemTooltip label="Infrastructure" collapsed={collapsed}>
							<Link
								to="/infrastructure"
								{...itemProps(
									pathname.startsWith("/infrastructure"),
									collapsed,
								)}
							>
								<ItemLabel
									icon={Server}
									label="Infrastructure"
									collapsed={collapsed}
								/>
							</Link>
						</ItemTooltip>
					)}
				</Group>
				<SettingsGroups collapsed={collapsed} />
			</nav>
			<div className="flex-none border-t border-sidebar-border p-2">
				<SupportChatItem collapsed={collapsed} onOpen={onOpenChat} />
				<UserMenu collapsed={collapsed} />
			</div>
		</>
	);
};

export const AppSidebar = ({
	collapsed,
	onToggle,
	mobileOpen,
	onMobileOpenChange,
}: {
	collapsed: boolean;
	onToggle: () => void;
	mobileOpen: boolean;
	onMobileOpenChange: (open: boolean) => void;
}) => (
	<>
		<aside className="sticky top-0 z-40 h-dvh w-(--sidebar-width) flex-none p-2 text-sidebar-foreground transition-[width] duration-200 ease-out max-md:hidden motion-reduce:transition-none">
			<div className="flex h-full flex-col overflow-hidden rounded-xl border border-sidebar-border bg-sidebar">
				<SidebarContent collapsed={collapsed} />
			</div>
			<button
				type="button"
				tabIndex={-1}
				aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
				title="Toggle sidebar (⌘B)"
				onClick={onToggle}
				className={cn(
					"absolute inset-y-5 right-[2px] w-[13px] after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors hover:after:bg-muted-foreground/50",
					collapsed ? "cursor-e-resize" : "cursor-w-resize",
				)}
			/>
		</aside>
		<Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
			<SheetContent
				side="left"
				showCloseButton={false}
				aria-describedby={undefined}
				className="gap-0 bg-sidebar p-0 text-sidebar-foreground md:hidden"
			>
				<SheetTitle className="sr-only">Navigation</SheetTitle>
				<SidebarContent
					collapsed={false}
					onOpenChat={() => onMobileOpenChange(false)}
				/>
			</SheetContent>
		</Sheet>
	</>
);
