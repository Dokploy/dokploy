import { Link, useLocation } from "@tanstack/react-router";
import {
	BookOpen,
	Boxes,
	ChevronRight,
	CircleHelp,
	CreditCard,
	FolderKanban,
	Gem,
	HardDrive,
	House,
	type LucideIcon,
	PanelLeft,
	Plug,
	Search,
	Server,
	ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
	SETTINGS_GROUPS,
	SETTINGS_SECTION_META,
} from "~/components/dashboard/settings/section-meta";
import { AccountMenu } from "~/components/layouts/account-menu";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useWhitelabeling } from "~/utils/hooks/use-whitelabeling";

const openSearch = () =>
	document.dispatchEvent(
		new KeyboardEvent("keydown", { code: "KeyJ", metaKey: true }),
	);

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
		"flex flex-none items-center rounded-lg font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
		active
			? "bg-sidebar-accent text-sidebar-accent-foreground"
			: "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
		collapsed && "justify-center px-0!",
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

type SidebarGroup = Exclude<
	(typeof SETTINGS_GROUPS)[number],
	"Account" | "Organization"
>;

// Account and Organization pages live in the profile menu instead.
const SIDEBAR_GROUPS = SETTINGS_GROUPS.filter(
	(group): group is SidebarGroup =>
		group !== "Account" && group !== "Organization",
);

const GROUP_ICONS: Record<SidebarGroup, LucideIcon> = {
	Integrations: Plug,
	Security: ShieldCheck,
	Instance: HardDrive,
	Billing: CreditCard,
	Enterprise: Gem,
};

interface SettingsGroupsProps {
	sections: ReturnType<typeof useSettingsSections>;
	pathname: string;
	collapsed: boolean;
	onExpand?: () => void;
	onNavigate?: () => void;
}

const SettingsGroups = ({
	sections,
	pathname,
	collapsed,
	onExpand,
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

	return SIDEBAR_GROUPS.map((group) => {
		const items = sections.filter((section) => section.group === group);
		if (items.length === 0) return null;
		const Icon = GROUP_ICONS[group];
		const open = openGroup === group && !collapsed;
		const active = activeGroup === group;
		return (
			<div key={group} className="flex flex-none flex-col">
				<button
					type="button"
					aria-label={group}
					aria-expanded={open}
					title={collapsed ? group : undefined}
					onClick={() => {
						// The options have no room next to the icons, so open the sidebar with them.
						if (collapsed) onExpand?.();
						setOpenGroup(open ? undefined : group);
					}}
					className={cn(
						itemClass(active && !open, collapsed),
						"h-10 gap-2 px-2 text-left text-sm",
						active && "text-sidebar-accent-foreground",
					)}
				>
					<Icon className="size-4 flex-none text-sidebar-foreground" />
					{!collapsed && (
						<>
							<span className="flex-1 truncate">{group}</span>
							<ChevronRight
								aria-hidden
								className={cn(
									"size-3.5 flex-none transition-transform",
									open && "rotate-90",
								)}
							/>
						</>
					)}
				</button>
				{open && (
					<div className="mb-1 ml-4 flex flex-col border-l border-sidebar-border pl-2">
						{items.map((section) => {
							const current = section.key === activeKey;
							return (
								<Link
									key={section.key}
									to="/settings/$section"
									params={{ section: section.key }}
									onClick={onNavigate}
									aria-current={current ? "page" : undefined}
									className={cn(
										itemClass(current, false),
										"h-8 rounded-md px-2 text-[13px]",
									)}
								>
									<span className="flex-1 truncate">{section.label}</span>
								</Link>
							);
						})}
					</div>
				)}
			</div>
		);
	});
};

interface Props {
	collapsed?: boolean;
	onToggle?: () => void;
	onNavigate?: () => void;
}

export const SidebarContent = ({
	collapsed = false,
	onToggle,
	onNavigate,
}: Props) => {
	const items = useNavItems();
	const sections = useSettingsSections();
	const settingsSections = sections.filter((section) =>
		SIDEBAR_GROUPS.some((group) => group === section.group),
	);
	const organizationSection = sections.find(
		(section) => section.group === "Organization",
	)?.key;
	const { config: whitelabeling } = useWhitelabeling();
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
			<button
				type="button"
				aria-label="Search"
				title={collapsed ? "Search" : undefined}
				onClick={() => {
					onNavigate?.();
					openSearch();
				}}
				className={cn(
					"flex h-8 flex-none items-center gap-2 rounded-lg border border-input bg-background px-2 text-left text-sm text-muted-foreground transition-colors hover:border-muted-foreground/40 hover:text-foreground",
					collapsed && "justify-center px-0",
				)}
			>
				<Search className="size-4 flex-none" />
				{!collapsed && (
					<>
						<span className="flex-1 truncate">Search...</span>
						<span className="flex gap-1 max-md:hidden">
							{["⌘", "J"].map((key) => (
								<kbd
									key={key}
									className="flex size-5 items-center justify-center rounded bg-muted font-sans text-[11px] font-medium"
								>
									{key}
								</kbd>
							))}
						</span>
					</>
				)}
			</button>

			<nav
				aria-label="Primary"
				className="flex min-h-0 flex-1 flex-col overflow-y-auto"
			>
				{items.map((item) => {
					const active = item.match.test(pathname);
					return (
						<Link
							key={item.label}
							to={item.to}
							onClick={onNavigate}
							aria-current={active ? "page" : undefined}
							aria-label={item.label}
							title={collapsed ? item.label : undefined}
							className={cn(
								itemClass(active, collapsed),
								"h-10 gap-2 px-2 text-sm",
							)}
						>
							<item.icon className="size-4 flex-none text-sidebar-foreground" />
							{!collapsed && <span className="truncate">{item.label}</span>}
						</Link>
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
					onExpand={onToggle}
					onNavigate={onNavigate}
				/>
			</nav>

			<div
				className={cn(
					"grid flex-none gap-1",
					collapsed ? "grid-cols-1" : "grid-cols-2",
				)}
			>
				{footerLinks.map((link) => (
					<a
						key={link.label}
						href={link.href}
						target="_blank"
						rel="noreferrer"
						aria-label={link.label}
						title={collapsed ? link.label : undefined}
						className={cn(
							itemClass(true, collapsed),
							"h-8 min-w-0 justify-center gap-2 px-2 text-xs",
						)}
					>
						<link.icon className="size-3.5 flex-none" />
						{!collapsed && <span className="truncate">{link.label}</span>}
					</a>
				))}
			</div>

			<div className="-mx-4 flex-none border-t border-sidebar-border px-4 pt-3">
				<div className={cn("flex items-center gap-2", collapsed && "flex-col")}>
					<AccountMenu
						collapsed={collapsed}
						organizationSection={organizationSection}
						onNavigate={onNavigate}
					/>
					{onToggle && (
						<button
							type="button"
							aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
							title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
							aria-expanded={!collapsed}
							onClick={onToggle}
							className={cn(
								"flex flex-none items-center justify-center rounded-lg border border-input text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground",
								collapsed ? "size-8" : "size-10",
							)}
						>
							<PanelLeft className="size-4" />
						</button>
					)}
				</div>
			</div>
		</div>
	);
};
