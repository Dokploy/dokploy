import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
	Boxes,
	Check,
	ChevronsUpDown,
	LogOut,
	Menu,
	Palette,
	Pencil,
	Plus,
	Search,
	Server,
	Settings,
	Star,
	Trash2,
	User,
	X,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { AddOrganization } from "~/components/dashboard/organization/handle-organization";
import { UpdateServerButton } from "~/components/layouts/update-server";
import { resetPostHog } from "~/components/shared/analytics";
import { Logo } from "~/components/shared/logo";
import { UserAvatar } from "~/components/shared/user-avatar";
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
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Input } from "~/components/ui/input";
import { authClient } from "~/lib/auth-client";
import { clearPricingSelection } from "~/lib/pricing-selection";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useWhitelabeling } from "~/utils/hooks/use-whitelabeling";
import { ThemeSwitcher } from "./theme-switcher";

const HEADER_SLOT_ID = "header-slot";

// Pages put their own context (breadcrumb, view tabs) in the header row instead of a second bar.
export const HeaderSlot = ({ children }: { children: ReactNode }) => {
	const [slot, setSlot] = useState<HTMLElement | null>(null);
	useEffect(() => setSlot(document.getElementById(HEADER_SLOT_ID)), []);
	return slot ? createPortal(children, slot) : null;
};

const NAV = [
	{ to: "/projects", label: "Projects" },
	{ to: "/infrastructure", label: "Infrastructure" },
	{ to: "/settings", label: "Settings" },
] as const;

const DefaultOrgStar = ({
	isDefault,
	onSet,
}: {
	isDefault: boolean;
	onSet: () => void;
}) => (
	<button
		type="button"
		aria-label={isDefault ? "Default organization" : "Set as default"}
		title={isDefault ? "Default organization" : "Set as default"}
		aria-pressed={isDefault}
		// Inside a menu item: without stopping the event, the click would also switch to this organization.
		onClick={(e) => {
			e.preventDefault();
			e.stopPropagation();
			if (!isDefault) onSet();
		}}
		onKeyDown={(e) => e.stopPropagation()}
		className={cn(
			"flex size-6 flex-none items-center justify-center rounded-md transition-colors hover:bg-foreground/10",
			isDefault ? "text-amber-500" : "text-muted-foreground",
		)}
	>
		<Star
			className={cn("size-3.5", isDefault && "fill-amber-500 stroke-amber-500")}
		/>
	</button>
);

const OrgRowAction = ({
	label,
	onClick,
	className,
	children,
}: {
	label: string;
	onClick: () => void;
	className?: string;
	children: ReactNode;
}) => (
	<button
		type="button"
		aria-label={label}
		title={label}
		onClick={(e) => {
			e.preventDefault();
			e.stopPropagation();
			onClick();
		}}
		onKeyDown={(e) => e.stopPropagation()}
		className={cn(
			"flex size-6 flex-none items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground",
			className,
		)}
	>
		{children}
	</button>
);

const openSearch = () =>
	document.dispatchEvent(
		new KeyboardEvent("keydown", { code: "KeyJ", metaKey: true }),
	);

export const Header = () => {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { data: user } = api.user.get.useQuery();
	const { data: organizations, refetch: refetchOrganizations } =
		api.organization.all.useQuery();
	const setDefaultOrganization = api.organization.setDefault.useMutation();
	const { data: activeOrganization } = api.organization.active.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { config: whitelabeling } = useWhitelabeling();
	const canSeeInfrastructure = !!(
		permissions?.docker.read ||
		permissions?.traefikFiles.read ||
		permissions?.server.read ||
		permissions?.sandbox.read
	);
	const canSeeServices =
		permissions?.service.read ||
		permissions?.domain.read ||
		permissions?.deployment.read ||
		permissions?.backup.read ||
		permissions?.volumeBackup.read;
	const nav = NAV.filter(
		(item) => item.to !== "/infrastructure" || canSeeInfrastructure,
	);
	const [menuOpen, setMenuOpen] = useState(false);
	const deleteOrganization = api.organization.delete.useMutation();
	const [orgMenuOpen, setOrgMenuOpen] = useState(false);
	const [orgSearch, setOrgSearch] = useState("");
	const [orgDialog, setOrgDialog] = useState<
		| { mode: "create" }
		| { mode: "edit"; id: string }
		| { mode: "delete"; id: string; name: string }
		| null
	>(null);
	const openOrgDialog = (dialog: NonNullable<typeof orgDialog>) => {
		setOrgMenuOpen(false);
		setOrgDialog(dialog);
	};
	const filteredOrganizations = organizations?.filter((org) =>
		org.name.toLowerCase().includes(orgSearch.trim().toLowerCase()),
	);
	const canCreateOrganization = isCloud || user?.isInstanceOwner;

	const fullName =
		`${user?.user?.firstName ?? ""} ${user?.user?.lastName ?? ""}`.trim();

	return (
		<header className="group/header sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur-md">
			<div className="flex h-14 items-center gap-4 px-5">
				<Link to="/projects" aria-label="Home" className="flex-none">
					<Logo
						className="size-6"
						logoUrl={whitelabeling?.logoUrl || undefined}
						logoLightUrl={whitelabeling?.logoLightUrl || undefined}
					/>
				</Link>
				<span
					aria-hidden
					className="text-lg text-muted-foreground/30 max-md:hidden"
				>
					/
				</span>

				<DropdownMenu
					open={orgMenuOpen}
					onOpenChange={(open) => {
						setOrgMenuOpen(open);
						if (!open) setOrgSearch("");
					}}
				>
					<DropdownMenuTrigger className="flex h-[34px] items-center gap-2 border border-transparent px-2 text-sm font-semibold hover:border-muted-foreground/30 hover:bg-accent rounded-md">
						<OrgAvatar
							name={activeOrganization?.name}
							logo={activeOrganization?.logo}
							className="size-4 rounded-[4px] bg-foreground text-[10px] text-background"
						/>
						<span className="max-w-48 truncate max-md:hidden">
							{activeOrganization?.name}
						</span>
						<ChevronsUpDown className="size-3.5 text-muted-foreground" />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" className="w-80 p-0">
						<div className="flex flex-col gap-2 border-b border-border p-2">
							<div className="flex items-center justify-between pl-1.5">
								<span className="app-label">Organizations</span>
								{canCreateOrganization && (
									<Button
										variant="ghost"
										size="xs"
										onClick={() => openOrgDialog({ mode: "create" })}
									>
										<Plus />
										Create new
									</Button>
								)}
							</div>
							<div className="relative">
								<Search className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
								<Input
									value={orgSearch}
									onChange={(e) => setOrgSearch(e.target.value)}
									// The menu's typeahead would otherwise steal the keystrokes.
									onKeyDown={(e) => {
										if (e.key !== "Escape") e.stopPropagation();
									}}
									placeholder="Search organizations..."
									className="h-8 pl-8"
								/>
							</div>
						</div>
						<div className="max-h-80 overflow-y-auto p-1">
							{filteredOrganizations?.length === 0 && (
								<p className="px-2 py-6 text-center text-sm text-muted-foreground">
									No organizations found
								</p>
							)}
							{filteredOrganizations?.map((org) => {
								const canManage =
									org.ownerId === user?.user?.id ||
									org.members?.[0]?.role === "owner";
								return (
									<DropdownMenuItem
										key={org.id}
										className="group/org h-9 gap-2.5"
										onSelect={async () => {
											await authClient.organization.setActive({
												organizationId: org.id,
											});
											window.location.reload();
										}}
									>
										<OrgAvatar
											name={org.name}
											logo={org.logo}
											className="size-5 rounded-[5px] bg-input text-[11px]"
										/>
										<span className="flex-1 truncate font-medium">
											{org.name}
										</span>
										{org.id === activeOrganization?.id && (
											<Check className="size-3.5" />
										)}
										<DefaultOrgStar
											isDefault={org.members?.[0]?.isDefault ?? false}
											onSet={async () => {
												await setDefaultOrganization
													.mutateAsync({ organizationId: org.id })
													.then(() => {
														refetchOrganizations();
														toast.success(
															`${org.name} is now your default organization`,
														);
													})
													.catch((error) => toast.error(error.message));
											}}
										/>
										{canManage && (
											<>
												<OrgRowAction
													label="Edit organization"
													onClick={() =>
														openOrgDialog({ mode: "edit", id: org.id })
													}
												>
													<Pencil className="size-3.5" />
												</OrgRowAction>
												<OrgRowAction
													label="Delete organization"
													className="hover:text-destructive"
													onClick={() =>
														openOrgDialog({
															mode: "delete",
															id: org.id,
															name: org.name,
														})
													}
												>
													<Trash2 className="size-3.5" />
												</OrgRowAction>
											</>
										)}
									</DropdownMenuItem>
								);
							})}
						</div>
					</DropdownMenuContent>
				</DropdownMenu>
				{orgDialog?.mode === "edit" && (
					<AddOrganization
						organizationId={orgDialog.id}
						open
						onOpenChange={(open) => !open && setOrgDialog(null)}
					/>
				)}
				<AddOrganization
					open={orgDialog?.mode === "create"}
					onOpenChange={(open) => !open && setOrgDialog(null)}
				/>
				<AlertDialog
					open={orgDialog?.mode === "delete"}
					onOpenChange={(open) => !open && setOrgDialog(null)}
				>
					<AlertDialogContent>
						<AlertDialogHeader>
							<AlertDialogTitle>Delete organization</AlertDialogTitle>
							<AlertDialogDescription>
								{orgDialog?.mode === "delete" && (
									<>
										<span className="font-medium text-foreground">
											{orgDialog.name}
										</span>{" "}
										and everything in it will be permanently deleted. This
										action cannot be undone.
									</>
								)}
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>Cancel</AlertDialogCancel>
							<AlertDialogAction
								variant="destructive"
								disabled={deleteOrganization.isPending}
								onClick={async () => {
									if (orgDialog?.mode !== "delete") return;
									const wasActive = orgDialog.id === activeOrganization?.id;
									await deleteOrganization
										.mutateAsync({ organizationId: orgDialog.id })
										.then(() => {
											toast.success("Organization deleted");
											if (wasActive) {
												window.location.reload();
												return;
											}
											refetchOrganizations();
										})
										.catch((error) =>
											toast.error(
												error?.message || "Error deleting organization",
											),
										);
								}}
							>
								Delete
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				</AlertDialog>

				<div
					id={HEADER_SLOT_ID}
					className="flex min-w-0 items-center gap-2 self-stretch empty:hidden"
				/>
				<nav
					aria-label="Primary"
					className="ml-3 flex self-stretch group-has-[#header-slot:not(:empty)]/header:hidden max-md:hidden"
				>
					{nav.map((item) => (
						<Link
							key={item.to}
							to={item.to}
							params={{}}
							className="flex items-center px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
							activeProps={{
								className:
									"text-foreground! shadow-[inset_0_-1px_0_var(--foreground)]",
							}}
						>
							{item.label}
						</Link>
					))}
				</nav>

				<span className="flex-1" />

				{!isCloud && permissions?.organization.update && <UpdateServerButton />}

				<button
					type="button"
					aria-label="Search"
					onClick={openSearch}
					className="flex h-[34px] flex-none items-center gap-2.5 border border-border bg-card px-2.5 text-left text-sm text-muted-foreground hover:border-muted-foreground/30 hover:text-foreground max-md:hidden lg:w-64 rounded-md"
				>
					<Search className="size-3.5" />
					<span className="flex-1 max-lg:hidden">Search or jump to…</span>
					<kbd className="border border-input px-1.5 font-sans text-[11px] max-lg:hidden rounded-md">
						⌘J
					</kbd>
				</button>

				<button
					type="button"
					aria-label={menuOpen ? "Close menu" : "Open menu"}
					aria-expanded={menuOpen}
					onClick={() => setMenuOpen(!menuOpen)}
					className="flex size-9 items-center justify-center border border-input hover:border-muted-foreground/30 hover:bg-accent md:hidden rounded-md"
				>
					{menuOpen ? <X className="size-4" /> : <Menu className="size-4" />}
				</button>

				<DropdownMenu>
					<DropdownMenuTrigger
						aria-label="Account menu"
						className="flex size-9 flex-none items-center justify-center rounded-full border border-input hover:border-muted-foreground/30"
					>
						<UserAvatar
							image={user?.user?.image}
							name={fullName || user?.user?.email || ""}
							className="size-full [&_[data-slot=avatar-fallback]]:bg-border [&_[data-slot=avatar-fallback]]:text-xs [&_[data-slot=avatar-fallback]]:font-semibold [&_[data-slot=avatar-fallback]]:text-foreground"
						/>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="w-60">
						<DropdownMenuLabel className="flex flex-col gap-0.5 py-2.5">
							<span className="text-sm font-semibold">
								{fullName || "Account"}
							</span>
							<span className="text-xs font-normal text-muted-foreground">
								{user?.user?.email}
							</span>
						</DropdownMenuLabel>
						<DropdownMenuSeparator />
						<DropdownMenuItem asChild className="h-8">
							<Link to="/settings/$section" params={{ section: "profile" }}>
								<User className="text-muted-foreground" />
								Profile
							</Link>
						</DropdownMenuItem>
						{canSeeServices && (
							<DropdownMenuItem asChild className="h-8">
								<Link to="/services">
									<Boxes className="text-muted-foreground" />
									Services
								</Link>
							</DropdownMenuItem>
						)}
						{canSeeInfrastructure && (
							<DropdownMenuItem asChild className="h-8">
								<Link to="/infrastructure">
									<Server className="text-muted-foreground" />
									Infrastructure
								</Link>
							</DropdownMenuItem>
						)}
						<DropdownMenuItem asChild className="h-8">
							<Link to="/settings">
								<Settings className="text-muted-foreground" />
								Settings
							</Link>
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<div className="flex h-8 items-center justify-between px-1.5 text-sm">
							<span className="flex items-center gap-1.5">
								<Palette className="size-4 text-muted-foreground" />
								Theme
							</span>
							<ThemeSwitcher />
						</div>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							className="h-8"
							onSelect={async () => {
								clearPricingSelection();
								await authClient.signOut();
								resetPostHog();
								queryClient.clear();
								await navigate({ to: "/" });
							}}
						>
							<LogOut className="text-muted-foreground" />
							Log out
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
			{menuOpen && (
				<nav
					aria-label="Mobile"
					className="flex flex-col border-t border-border bg-background px-4 pt-2 pb-5 md:hidden"
				>
					{nav.map((item) => (
						<Link
							key={item.to}
							to={item.to}
							params={{}}
							onClick={() => setMenuOpen(false)}
							className="flex h-13 items-center justify-between border-b border-border text-[15px] font-medium text-muted-foreground"
							activeProps={{ className: "text-foreground!" }}
						>
							{item.label}
							<span className="text-muted-foreground/70">→</span>
						</Link>
					))}
					<button
						type="button"
						onClick={() => {
							setMenuOpen(false);
							openSearch();
						}}
						className="mt-4 flex h-11 items-center gap-2 border border-input bg-card px-3 text-left text-sm text-muted-foreground hover:text-foreground rounded-md"
					>
						<Search className="size-4" />
						Search
					</button>
				</nav>
			)}
		</header>
	);
};

const OrgAvatar = ({
	name,
	logo,
	className,
}: {
	name?: string;
	logo?: string | null;
	className?: string;
}) => (
	<span
		className={cn(
			"flex flex-none items-center justify-center overflow-hidden font-bold",
			className,
			logo && "bg-transparent",
		)}
	>
		{logo ? (
			<img src={logo} alt="" className="size-full object-cover" />
		) : (
			name?.charAt(0).toUpperCase()
		)}
	</span>
);
