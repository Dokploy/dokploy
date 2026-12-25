import {
	Link,
	useLocation,
	useNavigate,
	useRouter,
} from "@tanstack/react-router";
import {
	Activity,
	ArrowLeft,
	Boxes,
	CalendarClock,
	Container,
	FileCog,
	FolderKanban,
	Globe,
	type LucideIcon,
	Network,
	Rocket,
	Search,
	Server,
	Settings,
	ShieldCheck,
	SquareTerminal,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
	type InfraSection,
	LOCAL_SERVER,
	SECTION_LABELS,
	SECTION_PATHS,
} from "~/components/dashboard/infrastructure/sections";
import {
	useActiveSection,
	useInfrastructure,
} from "~/components/dashboard/infrastructure/use-infrastructure";
import {
	SETTINGS_GROUPS,
	SETTINGS_SECTION_META,
} from "~/components/dashboard/settings/section-meta";
import { Logo } from "~/components/shared/logo";
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useWhitelabeling } from "~/utils/hooks/use-whitelabeling";
import { OrgSwitcher } from "./org-switcher";
import { UserMenu } from "./user-menu";

const INFRA_ICONS: Record<InfraSection, LucideIcon> = {
	monitoring: Activity,
	docker: Container,
	networks: Network,
	traefik: FileCog,
	security: ShieldCheck,
	schedules: CalendarClock,
	requests: Globe,
	sandboxes: SquareTerminal,
};

const isSettingsPath = (pathname: string) => /^\/settings(\/|$)/.test(pathname);

const itemProps = (active: boolean, collapsed: boolean) => ({
	"data-active": active || undefined,
	"aria-current": active ? ("page" as const) : undefined,
	className: cn(
		"flex h-8 flex-none items-center gap-2.5 rounded-md px-2 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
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

const WorkspaceGroup = ({ collapsed }: { collapsed: boolean }) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const pathname = useLocation({ select: (l) => l.pathname });
	const view = useLocation({
		select: (l) => (l.search as { view?: string }).view,
	});
	const onServices = pathname.startsWith("/services");
	const canSeeServices =
		permissions?.service.read ||
		permissions?.domain.read ||
		permissions?.backup.read ||
		permissions?.volumeBackup.read;

	return (
		<Group label="Workspace" collapsed={collapsed}>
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
						{...itemProps(onServices && view !== "deployments", collapsed)}
					>
						<ItemLabel icon={Boxes} label="Services" collapsed={collapsed} />
					</Link>
				</ItemTooltip>
			)}
			{permissions?.deployment.read && (
				<ItemTooltip label="Deployments" collapsed={collapsed}>
					<Link
						to="/services"
						search={{ view: "deployments" }}
						{...itemProps(onServices && view === "deployments", collapsed)}
					>
						<ItemLabel
							icon={Rocket}
							label="Deployments"
							collapsed={collapsed}
						/>
					</Link>
				</ItemTooltip>
			)}
		</Group>
	);
};

const InfrastructureGroup = ({ collapsed }: { collapsed: boolean }) => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const pathname = useLocation({ select: (l) => l.pathname });
	const [root, current] = pathname.split("/").filter(Boolean);
	const onInfrastructure = root === "infrastructure";
	const active = useActiveSection();
	const { data: deployServers } = api.server.withSSHKey.useQuery();
	const { data: buildServers } = api.server.buildServers.useQuery();
	// Cloud has no local Dokploy server, so outside infrastructure it links to the first remote one.
	const firstServer = isCloud
		? (deployServers?.[0] ?? buildServers?.[0])?.serverId
		: LOCAL_SERVER;
	const serverParam = (onInfrastructure && current) || firstServer;
	const { sections } = useInfrastructure(serverParam ?? LOCAL_SERVER);

	return (
		<Group label="Infrastructure" collapsed={collapsed}>
			{!serverParam || sections.length === 0 ? (
				<ItemTooltip label="Servers" collapsed={collapsed}>
					<Link
						to="/infrastructure"
						{...itemProps(onInfrastructure, collapsed)}
					>
						<ItemLabel icon={Server} label="Servers" collapsed={collapsed} />
					</Link>
				</ItemTooltip>
			) : (
				sections.map((section) => (
					<ItemTooltip
						key={section}
						label={SECTION_LABELS[section]}
						collapsed={collapsed}
					>
						<Link
							to={SECTION_PATHS[section]}
							params={{ serverId: serverParam }}
							{...itemProps(onInfrastructure && section === active, collapsed)}
						>
							<ItemLabel
								icon={INFRA_ICONS[section]}
								label={SECTION_LABELS[section]}
								collapsed={collapsed}
							/>
						</Link>
					</ItemTooltip>
				))
			)}
		</Group>
	);
};

const SettingsNav = ({
	collapsed,
	onBack,
}: {
	collapsed: boolean;
	onBack: () => void;
}) => {
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const pathname = useLocation({ select: (l) => l.pathname });
	const navigate = useNavigate();
	const [query, setQuery] = useState("");
	// The search box is hidden while collapsed, so a leftover query must not keep filtering.
	const q = collapsed ? "" : query.trim().toLowerCase();
	const matches = SETTINGS_SECTION_META.filter(
		(section) =>
			(!section.isEnabled ||
				section.isEnabled({
					role: auth?.role,
					isCloud: !!isCloud,
					permissions,
				})) &&
			(!q ||
				section.label.toLowerCase().includes(q) ||
				section.description.toLowerCase().includes(q)),
	);

	return (
		<>
			<div className="flex flex-none flex-col gap-2.5">
				<ItemTooltip label="Back" collapsed={collapsed}>
					<button
						type="button"
						onClick={onBack}
						className={itemProps(false, collapsed).className}
					>
						<ItemLabel icon={ArrowLeft} label="Back" collapsed={collapsed} />
					</button>
				</ItemTooltip>
				{!collapsed && (
					<label className="app-field flex h-9 flex-none items-center gap-2 border px-2.5">
						<Search
							className="size-3.5 flex-none text-muted-foreground/70"
							aria-hidden
						/>
						<input
							type="search"
							aria-label="Search settings"
							placeholder="Search settings"
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							onKeyDown={(e) => {
								const first = matches[0];
								if (e.key !== "Enter" || !q || !first) return;
								navigate({
									to: "/settings/$section",
									params: { section: first.key },
								});
							}}
							className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
						/>
					</label>
				)}
			</div>
			{matches.length === 0 && (
				<p className="px-2 text-xs text-muted-foreground">No settings match.</p>
			)}
			{SETTINGS_GROUPS.map((group) => {
				const sections = matches.filter((section) => section.group === group);
				if (sections.length === 0) return null;
				return (
					<Group key={group} label={group} collapsed={collapsed}>
						{sections.map((section) => {
							const path = `/settings/${section.key}`;
							return (
								<ItemTooltip
									key={section.key}
									label={section.label}
									collapsed={collapsed}
								>
									<Link
										to="/settings/$section"
										params={{ section: section.key }}
										{...itemProps(
											pathname === path || pathname.startsWith(`${path}/`),
											collapsed,
										)}
									>
										<ItemLabel
											icon={section.icon}
											label={section.label}
											collapsed={collapsed}
										/>
									</Link>
								</ItemTooltip>
							);
						})}
					</Group>
				);
			})}
		</>
	);
};

const SidebarContent = ({
	collapsed,
	onLeaveSettings,
}: {
	collapsed: boolean;
	onLeaveSettings: () => void;
}) => {
	const { config: whitelabeling } = useWhitelabeling();
	const navRef = useRef<HTMLElement>(null);
	const pathname = useLocation({ select: (l) => l.pathname });
	const { data: permissions } = api.user.getPermissions.useQuery();
	const inSettings = isSettingsPath(pathname);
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
			<div className="flex h-[57px] flex-none items-center border-b border-sidebar-border px-2">
				{!collapsed && (
					<Link
						to="/projects"
						aria-label="Home"
						className="mr-1 flex size-8 flex-none items-center justify-center"
					>
						<Logo
							className="size-6"
							logoUrl={whitelabeling?.logoUrl || undefined}
							logoLightUrl={whitelabeling?.logoLightUrl || undefined}
						/>
					</Link>
				)}
				<OrgSwitcher collapsed={collapsed} />
			</div>
			<nav
				ref={navRef}
				aria-label={inSettings ? "Settings" : "Primary"}
				className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-2 py-4"
			>
				{inSettings ? (
					<SettingsNav collapsed={collapsed} onBack={onLeaveSettings} />
				) : (
					<>
						<WorkspaceGroup collapsed={collapsed} />
						{canSeeInfrastructure && (
							<InfrastructureGroup collapsed={collapsed} />
						)}
					</>
				)}
			</nav>
			<div className="flex flex-none flex-col gap-1 border-t border-sidebar-border p-2">
				{!inSettings && (
					<ItemTooltip label="Settings" collapsed={collapsed}>
						<Link to="/settings" {...itemProps(false, collapsed)}>
							<ItemLabel
								icon={Settings}
								label="Settings"
								collapsed={collapsed}
							/>
						</Link>
					</ItemTooltip>
				)}
				<UserMenu collapsed={collapsed} />
			</div>
		</>
	);
};

export const AppSidebar = ({
	collapsed,
	mobileOpen,
	onMobileOpenChange,
}: {
	collapsed: boolean;
	mobileOpen: boolean;
	onMobileOpenChange: (open: boolean) => void;
}) => {
	const router = useRouter();
	const location = useLocation();
	const lastHref = useRef("/projects");
	useEffect(() => {
		if (!isSettingsPath(location.pathname)) lastHref.current = location.href;
	}, [location]);
	const leaveSettings = () => router.history.push(lastHref.current);

	return (
		<>
			<aside className="sticky top-0 flex h-dvh w-(--sidebar-width) flex-none flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-out max-md:hidden motion-reduce:transition-none">
				<SidebarContent collapsed={collapsed} onLeaveSettings={leaveSettings} />
			</aside>
			<Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
				<SheetContent
					side="left"
					showCloseButton={false}
					aria-describedby={undefined}
					className="gap-0 bg-sidebar p-0 text-sidebar-foreground md:hidden"
				>
					<SheetTitle className="sr-only">Navigation</SheetTitle>
					<SidebarContent collapsed={false} onLeaveSettings={leaveSettings} />
				</SheetContent>
			</Sheet>
		</>
	);
};
