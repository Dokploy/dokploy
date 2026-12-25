import { Link, useLocation } from "@tanstack/react-router";
import {
	Activity,
	Boxes,
	CalendarClock,
	Container,
	FileCog,
	FolderKanban,
	Globe,
	type LucideIcon,
	Network,
	Rocket,
	Server,
	ShieldCheck,
	SquareTerminal,
} from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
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
import { SETTINGS_SECTION_META } from "~/components/dashboard/settings/section-meta";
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

const SettingsGroup = ({ collapsed }: { collapsed: boolean }) => {
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const pathname = useLocation({ select: (l) => l.pathname });
	const sections = SETTINGS_SECTION_META.filter(
		(section) =>
			!section.isEnabled ||
			section.isEnabled({ role: auth?.role, isCloud: !!isCloud, permissions }),
	);

	return (
		<Group label="Settings" collapsed={collapsed}>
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
};

const SidebarContent = ({ collapsed }: { collapsed: boolean }) => {
	const { config: whitelabeling } = useWhitelabeling();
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
				aria-label="Primary"
				className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-2 py-4"
			>
				<WorkspaceGroup collapsed={collapsed} />
				{canSeeInfrastructure && <InfrastructureGroup collapsed={collapsed} />}
				<SettingsGroup collapsed={collapsed} />
			</nav>
			<div className="flex-none border-t border-sidebar-border p-2">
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
}) => (
	<>
		<aside className="sticky top-0 flex h-dvh w-(--sidebar-width) flex-none flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-out max-md:hidden motion-reduce:transition-none">
			<SidebarContent collapsed={collapsed} />
		</aside>
		<Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
			<SheetContent
				side="left"
				showCloseButton={false}
				aria-describedby={undefined}
				className="gap-0 bg-sidebar p-0 text-sidebar-foreground md:hidden"
			>
				<SheetTitle className="sr-only">Navigation</SheetTitle>
				<SidebarContent collapsed={false} />
			</SheetContent>
		</Sheet>
	</>
);
