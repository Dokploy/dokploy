import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Check, ChevronsUpDown, Menu, Search, Star, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { AddOrganization } from "~/components/dashboard/organization/handle-organization";
import { UpdateServerButton } from "~/components/layouts/update-server";
import { resetPostHog } from "~/components/shared/analytics";
import { Logo } from "~/components/shared/logo";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { authClient } from "~/lib/auth-client";
import { clearPricingSelection } from "~/lib/pricing-selection";
import { cn, getFallbackAvatarInitials } from "~/lib/utils";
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
			isDefault
				? "text-amber-500"
				: "text-muted-foreground opacity-0 group-hover/org:opacity-100 focus-visible:opacity-100",
		)}
	>
		<Star
			className={cn("size-3.5", isDefault && "fill-amber-500 stroke-amber-500")}
		/>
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
	const nav = NAV.filter(
		(item) => item.to !== "/infrastructure" || canSeeInfrastructure,
	);
	const [menuOpen, setMenuOpen] = useState(false);
	const [orgDialog, setOrgDialog] = useState<"edit" | "create" | null>(null);
	const canEditOrganization = user?.role === "owner";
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

				<DropdownMenu>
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
					<DropdownMenuContent align="start" className="w-72">
						<DropdownMenuLabel className="app-label">
							Organizations
						</DropdownMenuLabel>
						{organizations?.map((org) => (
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
								<span className="flex-1 truncate font-medium">{org.name}</span>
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
								{org.id === activeOrganization?.id && (
									<Check className="size-3.5" />
								)}
							</DropdownMenuItem>
						))}
						{(canEditOrganization || canCreateOrganization) && (
							<DropdownMenuSeparator />
						)}
						{canEditOrganization && (
							<DropdownMenuItem
								className="h-9 px-2.5 text-muted-foreground"
								onSelect={() => setOrgDialog("edit")}
							>
								Organization settings
							</DropdownMenuItem>
						)}
						{canCreateOrganization && (
							<DropdownMenuItem
								className="h-9 px-2.5 text-muted-foreground"
								onSelect={() => setOrgDialog("create")}
							>
								New organization
							</DropdownMenuItem>
						)}
					</DropdownMenuContent>
				</DropdownMenu>
				{activeOrganization && (
					<AddOrganization
						organizationId={activeOrganization.id}
						open={orgDialog === "edit"}
						onOpenChange={(open) => setOrgDialog(open ? "edit" : null)}
					/>
				)}
				<AddOrganization
					open={orgDialog === "create"}
					onOpenChange={(open) => setOrgDialog(open ? "create" : null)}
				/>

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
						className="flex size-9 flex-none items-center justify-center border border-input bg-border text-xs font-semibold hover:border-muted-foreground/30 rounded-full"
					>
						{getFallbackAvatarInitials(fullName || user?.user?.email)}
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
								Profile
							</Link>
						</DropdownMenuItem>
						{canSeeInfrastructure && (
							<DropdownMenuItem asChild className="h-8">
								<Link to="/infrastructure">Infrastructure</Link>
							</DropdownMenuItem>
						)}
						<DropdownMenuItem asChild className="h-8">
							<Link to="/settings">Settings</Link>
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<div className="flex h-8 items-center justify-between px-1.5 text-sm">
							Theme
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
