import {
	Check,
	ChevronsUpDown,
	Menu,
	Pencil,
	Plus,
	Search,
	Star,
	Trash2,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { AddOrganization } from "~/components/dashboard/organization/handle-organization";
import { NotificationsMenu } from "~/components/layouts/notifications-menu";
import { SearchButton } from "~/components/layouts/search-button";
import { ServerClock } from "~/components/layouts/server-clock";
import { UpdateServerButton } from "~/components/layouts/update-server";
import { Logo } from "~/components/shared/logo";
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
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useWhitelabeling } from "~/utils/hooks/use-whitelabeling";

const SEARCH_FROM = 5;
const HEADER_SLOT_ID = "header-slot";

// Pages put their own context (breadcrumb, view tabs) in the header row instead of a second bar.
export const HeaderSlot = ({ children }: { children: ReactNode }) => {
	const [slot, setSlot] = useState<HTMLElement | null>(null);
	useEffect(() => setSlot(document.getElementById(HEADER_SLOT_ID)), []);
	return slot ? createPortal(children, slot) : null;
};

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

export const Header = ({ onOpenMenu }: { onOpenMenu: () => void }) => {
	const { data: user } = api.user.get.useQuery();
	const { data: organizations, refetch: refetchOrganizations } =
		api.organization.all.useQuery();
	const setDefaultOrganization = api.organization.setDefault.useMutation();
	const { data: activeOrganization } = api.organization.active.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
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

	return (
		<header className="relative z-30 flex-none">
			<div className="flex h-14 items-center gap-3 px-4 md:pr-6">
				<button
					type="button"
					aria-label="Open menu"
					onClick={onOpenMenu}
					className="flex size-8 flex-none items-center justify-center rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground md:hidden"
				>
					<Menu className="size-4" />
				</button>
				<DropdownMenu
					open={orgMenuOpen}
					onOpenChange={(open) => {
						setOrgMenuOpen(open);
						if (!open) setOrgSearch("");
					}}
				>
					<DropdownMenuTrigger
						aria-label="Switch organization"
						className="flex h-10 min-w-0 items-center gap-2.5 rounded-lg border border-input bg-sidebar px-2 text-left text-sm font-medium outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-sidebar-accent md:w-56 md:flex-none"
					>
						<OrgAvatar
							name={activeOrganization?.name}
							logo={activeOrganization?.logo}
						/>
						<span className="min-w-0 flex-1 truncate max-md:hidden">
							{activeOrganization?.name}
						</span>
						<ChevronsUpDown className="size-4 flex-none text-muted-foreground" />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" className="w-80">
						<DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
							Organizations
						</DropdownMenuLabel>
						{(organizations?.length ?? 0) > SEARCH_FROM && (
							<div className="relative px-1 pb-1">
								<Search className="pointer-events-none absolute top-4 left-3.5 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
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
						)}
						<div className="max-h-80 overflow-y-auto">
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
										className="h-10 gap-2.5"
										onSelect={async () => {
											await authClient.organization.setActive({
												organizationId: org.id,
											});
											window.location.reload();
										}}
									>
										<OrgAvatar name={org.name} logo={org.logo} />
										<span className="flex-1 truncate font-medium">
											{org.name}
										</span>
										{org.id === activeOrganization?.id && (
											<Check className="size-4" />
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
						{canCreateOrganization && (
							<>
								<DropdownMenuSeparator />
								<DropdownMenuItem
									className="h-8"
									onSelect={() => openOrgDialog({ mode: "create" })}
								>
									<Plus className="text-muted-foreground" />
									New organization
								</DropdownMenuItem>
							</>
						)}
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
					className="flex min-w-0 items-center gap-2 self-stretch bg-sidebar empty:hidden"
				/>
				<span className="flex-1" />

				{!isCloud && permissions?.organization.update && <UpdateServerButton />}
				<SearchButton />
				{isCloud === false && <ServerClock />}
				<NotificationsMenu />
			</div>
		</header>
	);
};

const OrgAvatar = ({ name, logo }: { name?: string; logo?: string | null }) => {
	const { config } = useWhitelabeling();
	return (
		<span
			aria-hidden
			className="flex size-6 flex-none items-center justify-center overflow-hidden rounded-full"
		>
			{logo ? (
				<img src={logo} alt="" className="size-full object-cover" />
			) : (
				name && (
					<Logo
						className="size-5"
						logoUrl={config?.logoUrl || undefined}
						logoLightUrl={config?.logoLightUrl || undefined}
					/>
				)
			)}
		</span>
	);
};
