"use client";
import { Link, useRouterState } from "@tanstack/react-router";
import type { inferRouterOutputs } from "@trpc/server";
import {
	Activity,
	BarChartHorizontalBigIcon,
	Bell,
	BlocksIcon,
	BookIcon,
	BotIcon,
	Box,
	Boxes,
	ChevronRight,
	ChevronsUpDown,
	CircleHelp,
	ClipboardList,
	Clock,
	CreditCard,
	Folder,
	Forward,
	GalleryVerticalEnd,
	GitBranch,
	Globe,
	HardDrive,
	House,
	Key,
	KeyRound,
	LayoutGrid,
	Loader2,
	LogIn,
	type LucideIcon,
	Package,
	Palette,
	ScrollText,
	Server,
	ShieldCheck,
	Smartphone,
	Star,
	Tags,
	Trash2,
	User,
	Users,
	Vault,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { AppRouter } from "@/server/api/root";
import { TruncateTooltip } from "~/components/shared/truncate-tooltip";
import { Badge } from "~/components/ui/badge";
import {
	Breadcrumb,
	BreadcrumbItem,
	BreadcrumbLink,
	BreadcrumbList,
} from "~/components/ui/breadcrumb";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "~/components/ui/collapsible";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "~/components/ui/command";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { Separator } from "~/components/ui/separator";
import {
	SIDEBAR_COOKIE_NAME,
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarInset,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuSub,
	SidebarMenuSubButton,
	SidebarMenuSubItem,
	SidebarProvider,
	SidebarRail,
	SidebarTrigger,
	useSidebar,
} from "~/components/ui/sidebar";
import { authClient } from "~/lib/auth-client";
import { installDemoToastGuard } from "~/lib/demo-notice";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { NoServerBanner } from "../dashboard/billing/no-server-banner";
import { TrialBanner } from "../dashboard/billing/trial-banner";
import { DemoBanner } from "./demo-banner";
import { AddOrganization } from "../dashboard/organization/handle-organization";
import { DialogAction } from "../shared/dialog-action";
import { Logo } from "../shared/logo";
import { Button } from "../ui/button";
import { TimeBadge } from "../ui/time-badge";
import { UpdateServerButton } from "./update-server";
import { UserNav } from "./user-nav";

// The types of the queries we are going to use
type AuthQueryOutput = inferRouterOutputs<AppRouter>["user"]["get"];
type PermissionsOutput =
	inferRouterOutputs<AppRouter>["user"]["getPermissions"];

type EnabledOpts = {
	auth?: AuthQueryOutput;
	permissions?: PermissionsOutput;
	isCloud: boolean;
};

type SingleNavItem = {
	isSingle?: true;
	title: string;
	url: string;
	icon?: LucideIcon;
	isEnabled?: (opts: EnabledOpts) => boolean;
};

// NavItem type
// Consists of a single item or a group of items
// If `isSingle` is true or undefined, the item is a single item
// If `isSingle` is false, the item is a group of items
type NavItem =
	| SingleNavItem
	| {
			isSingle: false;
			title: string;
			icon: LucideIcon;
			items: SingleNavItem[];
			isEnabled?: (opts: EnabledOpts) => boolean;
	  };

// ExternalLink type
// Represents an external link item (used for the help section)
type ExternalLink = {
	name: string;
	url: string;
	icon: React.ComponentType<{ className?: string }>;
	isEnabled?: (opts: EnabledOpts) => boolean;
};

// Menu type
// Consists of home, settings, and help items
type Menu = {
	home: NavItem[];
	settings: NavItem[];
	help: ExternalLink[];
};

// Menu items
// Consists of unfiltered home, settings, and help items
// The items are filtered based on the user's role and permissions
// The `isEnabled` function is called to determine if the item should be displayed
const MENU: Menu = {
	home: [
		{
			isSingle: true,
			title: "Home",
			url: "/dashboard/home",
			icon: House,
		},
		{
			isSingle: true,
			title: "Projects",
			url: "/dashboard/projects",
			icon: Folder,
		},
		{
			isSingle: true,
			title: "Overview",
			url: "/dashboard/overview",
			icon: LayoutGrid,
			// Only enabled for users with access to services
			isEnabled: ({ permissions }) => !!permissions?.service.read,
		},
		{
			isSingle: true,
			title: "Monitoring",
			url: "/dashboard/monitoring",
			icon: BarChartHorizontalBigIcon,
			// Only enabled in non-cloud environments (product decision) and if user has monitoring.read and docker.read
			isEnabled: ({ isCloud, permissions }) =>
				!isCloud &&
				!!permissions?.monitoring.read &&
				!!permissions?.docker.read,
		},
		{
			isSingle: true,
			title: "Schedules",
			url: "/dashboard/schedules",
			icon: Clock,
			isEnabled: ({ permissions }) => !!permissions?.organization.update,
		},
		{
			isSingle: true,
			title: "Sandboxes",
			url: "/dashboard/sandboxes",
			icon: Box,
			isEnabled: ({ permissions }) => !!permissions?.sandbox.read,
		},
		{
			isSingle: true,
			title: "Traefik File System",
			url: "/dashboard/traefik",
			icon: GalleryVerticalEnd,
			// Only enabled for users with access to Traefik files
			isEnabled: ({ permissions }) => !!permissions?.traefikFiles.read,
		},
		{
			isSingle: true,
			title: "Docker",
			url: "/dashboard/docker",
			icon: BlocksIcon,
			// Only enabled for users with access to Docker
			isEnabled: ({ permissions }) => !!permissions?.docker.read,
		},
		{
			isSingle: true,
			title: "Requests",
			url: "/dashboard/requests",
			icon: Forward,
			// Only enabled for users with access to Docker in non-cloud environments
			isEnabled: ({ permissions, isCloud }) =>
				!!(permissions?.docker.read && !isCloud),
		},

		// Legacy unused menu, adjusted to the new structure
		// {
		// 	isSingle: true,
		// 	title: "Projects",
		// 	url: "/dashboard/projects",
		// 	icon: Folder,
		// },
		// {
		// 	isSingle: true,
		// 	title: "Monitoring",
		// 	icon: BarChartHorizontalBigIcon,
		// 	url: "/dashboard/settings/monitoring",
		// },
		// {
		//   isSingle: false,
		//   title: "Settings",
		//   icon: Settings2,
		//   items: [
		//     {
		//       title: "Profile",
		//       url: "/dashboard/settings/profile",
		//     },
		//     {
		//       title: "Users",
		//       url: "/dashboard/settings/users",
		//     },
		//     {
		//       title: "SSH Key",
		//       url: "/dashboard/settings/ssh-keys",
		//     },
		//     {
		//       title: "Git",
		//       url: "/dashboard/settings/git-providers",
		//     },
		//   ],
		// },
		// {
		//   isSingle: false,
		//   title: "Integrations",
		//   icon: BlocksIcon,
		//   items: [
		//     {
		//       title: "S3 Destinations",
		//       url: "/dashboard/settings/destinations",
		//     },
		//     {
		//       title: "Registry",
		//       url: "/dashboard/settings/registry",
		//     },
		//     {
		//       title: "Notifications",
		//       url: "/dashboard/settings/notifications",
		//     },
		//   ],
		// },
	],

	settings: [
		{
			isSingle: true,
			title: "Web Server",
			url: "/dashboard/settings/server",
			icon: Activity,
			// Only enabled for admins in non-cloud environments
			isEnabled: ({ permissions, isCloud }) =>
				!!(permissions?.organization.update && !isCloud),
		},
		{
			isSingle: true,
			title: "Profile",
			url: "/dashboard/settings/profile",
			icon: User,
		},
		{
			isSingle: true,
			title: "Sessions",
			icon: Smartphone,
			url: "/dashboard/settings/sessions",
		},
		{
			isSingle: true,
			title: "Remote Servers",
			url: "/dashboard/settings/servers",
			icon: Server,
			isEnabled: ({ permissions }) => !!permissions?.server.read,
		},
		{
			isSingle: true,
			title: "Deployments",
			url: "/dashboard/settings/deployments",
			icon: Boxes,
			isEnabled: ({ permissions, isCloud }) =>
				!!(permissions?.server.read && !isCloud),
		},
		{
			isSingle: true,
			title: "Users",
			icon: Users,
			url: "/dashboard/settings/users",
			// Only enabled for users with member.read permission
			isEnabled: ({ permissions }) => !!permissions?.member.read,
		},
		{
			isSingle: true,
			title: "Audit Logs",
			icon: ClipboardList,
			url: "/dashboard/settings/audit-logs",
			isEnabled: ({ permissions }) => !!permissions?.auditLog.read,
		},
		{
			isSingle: true,
			title: "SSH Keys",
			icon: KeyRound,
			url: "/dashboard/settings/ssh-keys",
			// Only enabled for users with access to SSH keys
			isEnabled: ({ permissions }) => !!permissions?.sshKeys.read,
		},
		{
			title: "AI",
			icon: BotIcon,
			url: "/dashboard/settings/ai",
			isSingle: true,
			isEnabled: ({ permissions }) =>
				!!(
					permissions?.ai.read ||
					permissions?.ai.create ||
					permissions?.ai.update ||
					permissions?.ai.delete
				),
		},
		{
			isSingle: true,
			title: "Tags",
			url: "/dashboard/settings/tags",
			icon: Tags,
			isEnabled: ({ permissions }) => !!permissions?.tag.read,
		},
		{
			isSingle: true,
			title: "Git",
			url: "/dashboard/settings/git-providers",
			icon: GitBranch,
			// Only enabled for users with access to Git providers
			isEnabled: ({ permissions }) => !!permissions?.gitProviders.read,
		},
		{
			isSingle: true,
			title: "Registry",
			url: "/dashboard/settings/registry",
			icon: Package,
			isEnabled: ({ permissions }) => !!permissions?.registry.read,
		},
		{
			isSingle: true,
			title: "Logs & Metrics",
			url: "/dashboard/settings/logs-and-metrics",
			icon: ScrollText,
			isEnabled: ({ permissions }) => !!permissions?.telemetryProvider.read,
		},
		{
			isSingle: true,
			title: "Secrets",
			url: "/dashboard/settings/secrets",
			icon: Vault,
			isEnabled: ({ permissions }) => !!permissions?.vaultProvider.create,
		},
		{
			isSingle: true,
			title: "DNS Providers",
			url: "/dashboard/settings/dns",
			icon: Globe,
			isEnabled: ({ permissions }) => !!permissions?.dnsProvider.read,
		},
		{
			isSingle: true,
			title: "S3 Destinations",
			url: "/dashboard/settings/destinations",
			icon: HardDrive,
			isEnabled: ({ permissions }) => !!permissions?.destination.read,
		},

		{
			isSingle: true,
			title: "Certificates",
			url: "/dashboard/settings/certificates",
			icon: ShieldCheck,
			isEnabled: ({ permissions }) => !!permissions?.certificate.read,
		},
		{
			isSingle: true,
			title: "Notifications",
			url: "/dashboard/settings/notifications",
			icon: Bell,
			// Only enabled for users with access to notifications
			isEnabled: ({ permissions }) => !!permissions?.notification.read,
		},
		{
			isSingle: true,
			title: "Billing",
			url: "/dashboard/settings/billing",
			icon: CreditCard,
			// Only enabled for owners in cloud environments
			isEnabled: ({ auth, isCloud }) => !!(auth?.role === "owner" && isCloud),
		},
		{
			isSingle: true,
			title: "License",
			url: "/dashboard/settings/license",
			icon: Key,
			// Only enabled for owners
			isEnabled: ({ auth }) => !!(auth?.role === "owner"),
		},
		{
			isSingle: true,
			title: "SSO",
			url: "/dashboard/settings/sso",
			icon: LogIn,
			// Enabled for admins in both cloud and self-hosted (enterprise)
			isEnabled: ({ permissions }) => !!permissions?.organization.update,
		},
		{
			isSingle: true,
			title: "Whitelabeling",
			url: "/dashboard/settings/whitelabeling",
			icon: Palette,
			// Only enabled for owners in non-cloud environments (enterprise)
			isEnabled: ({ auth, isCloud }) => !!(auth?.role === "owner" && !isCloud),
		},
	],

	help: [
		{
			name: "Documentation",
			url: "https://docs.dokploy.com/docs/core",
			icon: BookIcon,
		},
		{
			name: "Support",
			url: "https://discord.gg/2tBnJ3jDJc",
			icon: CircleHelp,
		},
	],
} as const;

/**
 * Creates a menu based on the current user's role and permissions
 * @returns a menu object with the home, settings, and help items
 */
function createMenuForAuthUser(opts: {
	auth?: AuthQueryOutput;
	permissions?: PermissionsOutput;
	isCloud: boolean;
	whitelabeling?: {
		docsUrl?: string | null;
		supportUrl?: string | null;
	} | null;
}): Menu {
	const filterEnabled = <
		T extends {
			isEnabled?: (o: EnabledOpts) => boolean;
		},
	>(
		items: readonly T[],
	): T[] =>
		items.filter((item) =>
			!item.isEnabled
				? true
				: item.isEnabled({
						auth: opts.auth,
						permissions: opts.permissions,
						isCloud: opts.isCloud,
					}),
		) as T[];

	// Apply whitelabeling URL overrides to help items
	const helpItems = filterEnabled(MENU.help).map((item) => {
		if (opts.whitelabeling?.docsUrl && item.name === "Documentation") {
			return { ...item, url: opts.whitelabeling.docsUrl };
		}
		if (opts.whitelabeling?.supportUrl && item.name === "Support") {
			return { ...item, url: opts.whitelabeling.supportUrl };
		}
		return item;
	});

	return {
		home: filterEnabled(MENU.home),
		settings: filterEnabled(MENU.settings),
		help: helpItems,
	};
}

/**
 * Determines if an item url is active based on the current pathname
 * @returns true if the item url is active, false otherwise
 */
function isActiveRoute(opts: {
	/** The url of the item. Usually obtained from `item.url` */
	itemUrl: string;
	/** The current pathname. Usually obtained from the router state */
	pathname: string;
}): boolean {
	const normalizedItemUrl = opts.itemUrl?.replace("/projects", "/project");
	const normalizedPathname = opts.pathname?.replace("/projects", "/project");

	if (!normalizedPathname) return false;

	if (normalizedPathname === normalizedItemUrl) return true;

	if (normalizedPathname.startsWith(normalizedItemUrl)) {
		const nextChar = normalizedPathname.charAt(normalizedItemUrl.length);
		return nextChar === "/";
	}

	return false;
}

/**
 * Finds the active nav item based on the current pathname
 * @returns the active nav item with `SingleNavItem` type or undefined if none is active
 */
function findActiveNavItem(
	navItems: NavItem[],
	pathname: string,
): SingleNavItem | undefined {
	const found = navItems.find((item) =>
		item.isSingle !== false
			? // The current item is single, so check if the item url is active
				isActiveRoute({ itemUrl: item.url, pathname })
			: // The current item is not single, so check if any of the sub items are active
				item.items.some((item) =>
					isActiveRoute({ itemUrl: item.url, pathname }),
				),
	);

	if (found?.isSingle !== false) {
		// The found item is single, so return it
		return found;
	}

	// The found item is not single, so find the active sub item
	return found?.items.find((item) =>
		isActiveRoute({ itemUrl: item.url, pathname }),
	);
}

interface Props {
	children: React.ReactNode;
}

function LogoWrapper() {
	return <SidebarLogo />;
}

function SidebarLogo() {
	const { state } = useSidebar();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: user } = api.user.get.useQuery();
	const { data: session } = api.user.session.useQuery();
	const {
		data: organizations,
		refetch,
		isLoading,
	} = api.organization.all.useQuery();
	const { mutateAsync: deleteOrganization, isPending: isRemoving } =
		api.organization.delete.useMutation();
	const { mutateAsync: setDefaultOrganization, isPending: isSettingDefault } =
		api.organization.setDefault.useMutation();
	const { isMobile } = useSidebar();
	const { data: activeOrganization } = api.organization.active.useQuery();
	const { data: haveValidLicense } =
		api.licenseKey.haveValidLicenseKey.useQuery();

	const { data: invitations, refetch: refetchInvitations } =
		api.user.getInvitations.useQuery();
	const { data: ownershipTransfer } = api.ownershipTransfer.incoming.useQuery(
		undefined,
		{ enabled: isCloud === false },
	);
	const pendingCount = (invitations?.length ?? 0) + (ownershipTransfer ? 1 : 0);

	const [_activeTeam, setActiveTeam] = useState<
		typeof activeOrganization | null
	>(null);
	const [organizationSelectorOpen, setOrganizationSelectorOpen] =
		useState(false);

	useEffect(() => {
		if (activeOrganization) {
			setActiveTeam(activeOrganization);
		}
	}, [activeOrganization]);

	const renderNotificationBell = (buttonClassName?: string) => (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					variant="ghost"
					size="icon"
					className={cn("relative", buttonClassName)}
				>
					<Bell className="size-4" />
					{pendingCount > 0 && (
						<span className="absolute top-0 right-0 flex size-4 items-center justify-center rounded-full bg-blue-500 text-xs text-white">
							{pendingCount}
						</span>
					)}
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" side={"right"} className="w-80">
				<DropdownMenuLabel>Pending Invitations</DropdownMenuLabel>
				<div className="flex flex-col gap-2">
					{ownershipTransfer && (
						<DropdownMenuItem
							asChild
							className="flex flex-col items-start gap-1 p-3"
						>
							<Link to="/ownership-transfer">
								<div className="font-medium">Instance ownership transfer</div>
								<div className="text-xs text-muted-foreground break-words">
									From: {ownershipTransfer.fromUser.email}
								</div>
								<div className="text-xs text-muted-foreground">
									Expires:{" "}
									{new Date(ownershipTransfer.expiresAt).toLocaleString()}
								</div>
							</Link>
						</DropdownMenuItem>
					)}
					{invitations && invitations.length > 0 ? (
						invitations.map((invitation) => (
							<div key={invitation.id} className="flex flex-col gap-2">
								<DropdownMenuItem
									className="flex flex-col items-start gap-1 p-3"
									onSelect={(e) => e.preventDefault()}
								>
									<div className="font-medium">
										{invitation?.organization?.name}
									</div>
									<div className="text-xs text-muted-foreground">
										Expires: {new Date(invitation.expiresAt).toLocaleString()}
									</div>
									<div className="text-xs text-muted-foreground">
										Role: {invitation.role}
									</div>
								</DropdownMenuItem>
								<DialogAction
									title="Accept Invitation"
									description="Are you sure you want to accept this invitation?"
									type="default"
									onClick={async () => {
										const { error } =
											await authClient.organization.acceptInvitation({
												invitationId: invitation.id,
											});

										if (error) {
											toast.error(
												error.message || "Error accepting invitation",
											);
										} else {
											toast.success("Invitation accepted successfully");
											await refetchInvitations();
											await refetch();
										}
									}}
								>
									<Button size="sm" variant="secondary">
										Accept Invitation
									</Button>
								</DialogAction>
							</div>
						))
					) : pendingCount === 0 ? (
						<DropdownMenuItem disabled>No pending invitations</DropdownMenuItem>
					) : null}
				</div>
			</DropdownMenuContent>
		</DropdownMenu>
	);

	return (
		<>
			{isLoading ? (
				<div className="flex flex-row gap-2 items-center justify-center text-sm text-muted-foreground min-h-[5vh] pt-4">
					<Loader2 className="animate-spin size-4" />
				</div>
			) : (
				<SidebarMenu className="gap-0">
					<div className="flex items-center">
						{/* Organization Logo and Selector */}
						<SidebarMenuItem className="min-w-0 flex-1">
							{/* pl-1 keeps the 24px logo box on the same axis as the 16px nav icons in both states. */}
							<Popover
								open={organizationSelectorOpen}
								onOpenChange={setOrganizationSelectorOpen}
							>
								<PopoverTrigger asChild>
									<SidebarMenuButton
										size="lg"
										className="pl-1 data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground group-data-[collapsible=icon]:p-1!"
									>
										<div className="flex min-w-0 flex-1 items-center gap-2">
											<div className="flex size-6 shrink-0 items-center justify-center rounded-sm border">
												<Logo
													className="size-5 transition-all group-data-[collapsible=icon]:size-4"
													logoUrl={activeOrganization?.logo || undefined}
												/>
											</div>
											<div className="flex flex-col items-start min-w-0 flex-1 transition-opacity duration-200 ease-linear group-data-[collapsible=icon]:opacity-0">
												<div className="flex items-center gap-1.5 min-w-0 w-full">
													<TruncateTooltip
														text={
															activeOrganization?.name ?? "Select Organization"
														}
														className="text-sm font-medium"
													/>
													{haveValidLicense && (
														<Badge variant="blue" className="shrink-0">
															Enterprise
														</Badge>
													)}
												</div>
											</div>
										</div>
										<ChevronsUpDown className="ml-auto shrink-0 transition-opacity duration-200 ease-linear group-data-[collapsible=icon]:opacity-0" />
									</SidebarMenuButton>
								</PopoverTrigger>
								<PopoverContent
									className="w-96 p-0"
									align="start"
									side={isMobile ? "bottom" : "right"}
									sideOffset={4}
								>
									<Command>
										<CommandInput
											placeholder="Search organizations..."
											className="h-9"
										/>
										<CommandList className="max-h-[min(60vh,24rem)]">
											<CommandEmpty>No organizations found.</CommandEmpty>
											<CommandGroup heading="Organizations">
												{organizations?.map((org) => {
													const isDefault =
														org.members?.[0]?.isDefault ?? false;
													return (
														<CommandItem
															key={org.id}
															value={org.name}
															onSelect={async () => {
																setOrganizationSelectorOpen(false);
																await authClient.organization.setActive({
																	organizationId: org.id,
																});
																window.location.reload();
															}}
															className="flex items-center justify-between gap-1"
														>
															<div className="flex min-w-0 flex-1 items-center gap-2">
																<div className="flex size-6 shrink-0 items-center justify-center rounded-sm border">
																	<Logo
																		className={cn(
																			"transition-all",
																			state === "collapsed"
																				? "size-4"
																				: "size-5",
																		)}
																		logoUrl={org.logo ?? undefined}
																	/>
																</div>
																<span className="truncate">{org.name}</span>
															</div>

															<div
																className="flex shrink-0 items-center gap-2"
																onClick={(e) => e.stopPropagation()}
																onKeyDown={(e) => e.stopPropagation()}
															>
																<Button
																	variant="ghost"
																	size="icon"
																	className={cn(
																		"group",
																		isDefault
																			? "hover:bg-yellow-500/10"
																			: "hover:bg-blue-500/10",
																	)}
																	isLoading={isSettingDefault && !isDefault}
																	disabled={isDefault}
																	onClick={async (e) => {
																		if (isDefault) return;
																		e.stopPropagation();
																		await setDefaultOrganization({
																			organizationId: org.id,
																		})
																			.then(() => {
																				refetch();
																				toast.success(
																					"Default organization updated",
																				);
																			})
																			.catch((error) => {
																				toast.error(
																					error?.message ||
																						"Error setting default organization",
																				);
																			});
																	}}
																	title={
																		isDefault
																			? "Default organization"
																			: "Set as default"
																	}
																>
																	{isDefault ? (
																		<Star
																			fill="#eab308"
																			stroke="#eab308"
																			className="size-4 text-yellow-500"
																		/>
																	) : (
																		<Star
																			fill="none"
																			stroke="currentColor"
																			className="size-4 text-gray-400 group-hover:text-blue-500 transition-colors"
																		/>
																	)}
																</Button>
																{org.ownerId === session?.user?.id && (
																	<>
																		<AddOrganization organizationId={org.id} />
																		<DialogAction
																			title="Delete Organization"
																			description="Are you sure you want to delete this organization?"
																			type="destructive"
																			onClick={async () => {
																				await deleteOrganization({
																					organizationId: org.id,
																				})
																					.then(() => {
																						refetch();
																						toast.success(
																							"Organization deleted successfully",
																						);
																					})
																					.catch((error) => {
																						toast.error(
																							error?.message ||
																								"Error deleting organization",
																						);
																					});
																			}}
																		>
																			<Button
																				variant="ghost"
																				size="icon"
																				className="group hover:bg-red-500/10"
																				isLoading={isRemoving}
																			>
																				<Trash2 className="size-4 text-primary group-hover:text-red-500" />
																			</Button>
																		</DialogAction>
																	</>
																)}
															</div>
														</CommandItem>
													);
												})}
											</CommandGroup>
										</CommandList>
										{(isCloud || user?.isInstanceOwner) && (
											<div className="border-t p-1">
												<AddOrganization />
											</div>
										)}
									</Command>
								</PopoverContent>
							</Popover>
						</SidebarMenuItem>

						{/* Expanded slot: the bell shrinks out of the row while the sidebar collapses. Visibility is transitioned so it stays visible until the animation ends. */}
						<SidebarMenuItem className="ml-2 w-10 shrink-0 transition-[width,margin,opacity,visibility] duration-200 ease-linear group-data-[collapsible=icon]:invisible group-data-[collapsible=icon]:ml-0 group-data-[collapsible=icon]:w-0 group-data-[collapsible=icon]:overflow-hidden group-data-[collapsible=icon]:opacity-0">
							{renderNotificationBell()}
						</SidebarMenuItem>
					</div>

					{/* Collapsed slot: the bell row grows under the logo instead of jumping into place. */}
					<SidebarMenuItem className="invisible grid grid-rows-[0fr] opacity-0 transition-[grid-template-rows,margin,opacity,visibility] duration-200 ease-linear group-data-[collapsible=icon]:visible group-data-[collapsible=icon]:mt-2 group-data-[collapsible=icon]:grid-rows-[1fr] group-data-[collapsible=icon]:opacity-100">
						<div className="min-h-0 overflow-hidden">
							{renderNotificationBell("size-8 p-1.5")}
						</div>
					</SidebarMenuItem>
				</SidebarMenu>
			)}
		</>
	);
}

function MobileCloser() {
	const pathname = useRouterState({
		select: (s) => (s.resolvedLocation ?? s.location).pathname,
	});
	const { setOpenMobile, isMobile } = useSidebar();

	useEffect(() => {
		if (isMobile) {
			setOpenMobile(false);
		}
	}, [pathname, isMobile, setOpenMobile]);

	return null;
}

export default function Page({ children }: Props) {
	const [defaultOpen, setDefaultOpen] = useState<boolean | undefined>(
		undefined,
	);
	const [isLoaded, setIsLoaded] = useState(false);

	useEffect(() => {
		const cookieValue = document.cookie
			.split("; ")
			.find((row) => row.startsWith(`${SIDEBAR_COOKIE_NAME}=`))
			?.split("=")[1];

		setDefaultOpen(cookieValue === undefined ? true : cookieValue === "true");
		setIsLoaded(true);
	}, []);

	const pathname = useRouterState({
		select: (s) => (s.resolvedLocation ?? s.location).pathname,
	});
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: dokployVersion } = api.settings.getDokployVersion.useQuery();
	const { data: whitelabeling } = api.whitelabeling.get.useQuery(undefined, {
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});

	const includesProjects = pathname?.includes("/dashboard/project");
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: demo } = api.settings.demo.useQuery();

	useEffect(() => {
		if (demo) installDemoToastGuard();
	}, [demo]);

	const {
		home: filteredHome,
		settings: filteredSettings,
		help,
	} = createMenuForAuthUser({
		auth,
		permissions,
		isCloud: !!isCloud,
		whitelabeling,
	});

	const activeItem = findActiveNavItem(
		[...filteredHome, ...filteredSettings],
		pathname,
	);

	if (!isLoaded) {
		return <div className="w-full h-screen bg-background" />; // Placeholder mientras se carga
	}

	return (
		<SidebarProvider
			defaultOpen={defaultOpen}
			open={defaultOpen}
			onOpenChange={(open) => {
				setDefaultOpen(open);

				// biome-ignore lint/suspicious/noDocumentCookie: this sets the cookie to keep the sidebar state.
				document.cookie = `${SIDEBAR_COOKIE_NAME}=${open}`;
			}}
			style={
				{
					"--sidebar-width": "19.5rem",
					"--sidebar-width-mobile": "19.5rem",
				} as React.CSSProperties
			}
		>
			<MobileCloser />
			<Sidebar collapsible="icon" variant="floating">
				<SidebarHeader>
					{/* <SidebarMenuButton
						className="group-data-[collapsible=icon]:p-0!"
						size="lg"
					> */}
					<LogoWrapper />
					{/* </SidebarMenuButton> */}
				</SidebarHeader>
				<SidebarContent>
					<SidebarGroup>
						<SidebarGroupLabel>Home</SidebarGroupLabel>
						<SidebarMenu>
							{filteredHome.map((item) => {
								const isSingle = item.isSingle !== false;
								const isActive = isSingle
									? isActiveRoute({ itemUrl: item.url, pathname })
									: item.items.some((item) =>
											isActiveRoute({ itemUrl: item.url, pathname }),
										);

								return (
									<Collapsible
										key={item.title}
										asChild
										defaultOpen={isActive}
										className="group/collapsible"
									>
										<SidebarMenuItem>
											{isSingle ? (
												<SidebarMenuButton
													asChild
													tooltip={item.title}
													className={cn(isActive && "bg-border")}
												>
													<Link
														to={item.url}
														className="flex w-full items-center gap-2"
													>
														{item.icon && (
															<item.icon
																className={cn(isActive && "text-primary")}
															/>
														)}
														<span>{item.title}</span>
													</Link>
												</SidebarMenuButton>
											) : (
												<>
													<CollapsibleTrigger asChild>
														<SidebarMenuButton
															tooltip={item.title}
															isActive={isActive}
														>
															{item.icon && <item.icon />}

															<span>{item.title}</span>
															{item.items?.length && (
																<ChevronRight className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
															)}
														</SidebarMenuButton>
													</CollapsibleTrigger>
													<CollapsibleContent>
														<SidebarMenuSub>
															{item.items?.map((subItem) => (
																<SidebarMenuSubItem key={subItem.title}>
																	<SidebarMenuSubButton
																		asChild
																		className={cn(isActive && "bg-border")}
																	>
																		<Link
																			to={subItem.url}
																			className="flex w-full items-center"
																		>
																			{subItem.icon && (
																				<span className="mr-2">
																					<subItem.icon
																						className={cn(
																							"h-4 w-4 text-muted-foreground",
																							isActive && "text-primary",
																						)}
																					/>
																				</span>
																			)}
																			<span>{subItem.title}</span>
																		</Link>
																	</SidebarMenuSubButton>
																</SidebarMenuSubItem>
															))}
														</SidebarMenuSub>
													</CollapsibleContent>
												</>
											)}
										</SidebarMenuItem>
									</Collapsible>
								);
							})}
						</SidebarMenu>
					</SidebarGroup>
					<SidebarGroup>
						<SidebarGroupLabel>Settings</SidebarGroupLabel>
						<SidebarMenu className="gap-1">
							{filteredSettings.map((item) => {
								const isSingle = item.isSingle !== false;
								const isActive = isSingle
									? isActiveRoute({ itemUrl: item.url, pathname })
									: item.items.some((item) =>
											isActiveRoute({ itemUrl: item.url, pathname }),
										);

								return (
									<Collapsible
										key={item.title}
										asChild
										defaultOpen={isActive}
										className="group/collapsible"
									>
										<SidebarMenuItem>
											{isSingle ? (
												<SidebarMenuButton
													asChild
													tooltip={item.title}
													className={cn(isActive && "bg-border")}
												>
													<Link
														to={item.url}
														className="flex w-full items-center gap-2"
													>
														{item.icon && (
															<item.icon
																className={cn(isActive && "text-primary")}
															/>
														)}
														<span>{item.title}</span>
													</Link>
												</SidebarMenuButton>
											) : (
												<>
													<CollapsibleTrigger asChild>
														<SidebarMenuButton
															tooltip={item.title}
															isActive={isActive}
														>
															{item.icon && <item.icon />}

															<span>{item.title}</span>
															{item.items?.length && (
																<ChevronRight className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
															)}
														</SidebarMenuButton>
													</CollapsibleTrigger>
													<CollapsibleContent>
														<SidebarMenuSub>
															{item.items?.map((subItem) => (
																<SidebarMenuSubItem key={subItem.title}>
																	<SidebarMenuSubButton
																		asChild
																		className={cn(isActive && "bg-border")}
																	>
																		<Link
																			to={subItem.url}
																			className="flex w-full items-center"
																		>
																			{subItem.icon && (
																				<span className="mr-2">
																					<subItem.icon
																						className={cn(
																							"h-4 w-4 text-muted-foreground",
																							isActive && "text-primary",
																						)}
																					/>
																				</span>
																			)}
																			<span>{subItem.title}</span>
																		</Link>
																	</SidebarMenuSubButton>
																</SidebarMenuSubItem>
															))}
														</SidebarMenuSub>
													</CollapsibleContent>
												</>
											)}
										</SidebarMenuItem>
									</Collapsible>
								);
							})}
						</SidebarMenu>
					</SidebarGroup>
					<SidebarGroup className="group-data-[collapsible=icon]:hidden">
						<SidebarGroupLabel>Extra</SidebarGroupLabel>
						<SidebarMenu>
							{help.map((item: ExternalLink) => (
								<SidebarMenuItem key={item.name}>
									<SidebarMenuButton asChild>
										<a
											href={item.url}
											target="_blank"
											rel="noopener noreferrer"
											className="flex w-full items-center gap-2"
										>
											<span className="mr-2">
												<item.icon className="h-4 w-4" />
											</span>
											<span>{item.name}</span>
										</a>
									</SidebarMenuButton>
								</SidebarMenuItem>
							))}
						</SidebarMenu>
					</SidebarGroup>
				</SidebarContent>
				<SidebarFooter>
					<SidebarMenu className="flex flex-col gap-2">
						{!isCloud && permissions?.organization.update && (
							<SidebarMenuItem>
								<UpdateServerButton />
							</SidebarMenuItem>
						)}
						<SidebarMenuItem>
							<UserNav />
						</SidebarMenuItem>
						{(whitelabeling?.footerText || dokployVersion) && (
							// -mt-2 cancels the parent gap so the collapsed row takes no space.
							<div className="grid grid-rows-[1fr] overflow-hidden transition-[grid-template-rows,margin,opacity] duration-200 ease-linear group-data-[collapsible=icon]:-mt-2 group-data-[collapsible=icon]:grid-rows-[0fr] group-data-[collapsible=icon]:opacity-0">
								{/* On desktop the text keeps the expanded footer width, so long footers wrap the same way during the animation and do not reflow. */}
								<div className="flex min-h-0 w-full flex-col gap-2 px-3 text-center text-xs text-muted-foreground md:w-[calc(var(--sidebar-width)-2rem)]">
									{whitelabeling?.footerText && (
										<div>{whitelabeling.footerText}</div>
									)}
									{dokployVersion && <div>Version {dokployVersion}</div>}
								</div>
							</div>
						)}
					</SidebarMenu>
				</SidebarFooter>
				<SidebarRail />
			</Sidebar>
			<SidebarInset>
				{demo && <DemoBanner />}
				{isCloud === true && <TrialBanner />}
				{isCloud === true && <NoServerBanner />}
				{!includesProjects && (
					<header className="flex h-16 shrink-0 items-center gap-2 transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
						<div className="flex items-center justify-between w-full px-4">
							<div className="flex items-center gap-2">
								<SidebarTrigger className="-ml-1" />
								<Separator orientation="vertical" className="mr-2 h-4" />
								<Breadcrumb>
									<BreadcrumbList>
										<BreadcrumbItem className="block">
											<BreadcrumbLink asChild>
												<Link
													to={activeItem?.url || "/"}
													className="flex items-center gap-1.5"
												>
													{activeItem?.title}
												</Link>
											</BreadcrumbLink>
										</BreadcrumbItem>
									</BreadcrumbList>
								</Breadcrumb>
							</div>
							{!isCloud && <TimeBadge />}
						</div>
					</header>
				)}

				<div className="flex flex-col w-full p-2 pt-0 sm:p-4 sm:pt-0">
					{children}
				</div>
			</SidebarInset>
		</SidebarProvider>
	);
}
