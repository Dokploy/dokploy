import {
	Check,
	ChevronsUpDown,
	Pencil,
	Plus,
	Search,
	Star,
	Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { AddOrganization } from "~/components/dashboard/organization/handle-organization";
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
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Input } from "~/components/ui/input";
import { authClient } from "~/lib/auth-client";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useWhitelabeling } from "~/utils/hooks/use-whitelabeling";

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

export const OrgSwitcher = ({ collapsed }: { collapsed: boolean }) => {
	const { data: user } = api.user.get.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: organizations, refetch: refetchOrganizations } =
		api.organization.all.useQuery();
	const { data: activeOrganization } = api.organization.active.useQuery();
	const { data: haveValidLicense } =
		api.licenseKey.haveValidLicenseKey.useQuery();
	const setDefaultOrganization = api.organization.setDefault.useMutation();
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
		<>
			<DropdownMenu
				open={orgMenuOpen}
				onOpenChange={(open) => {
					setOrgMenuOpen(open);
					if (!open) setOrgSearch("");
				}}
			>
				<DropdownMenuTrigger
					aria-label="Switch organization"
					className={cn(
						"flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-md px-1.5 text-[14px] font-medium transition-colors hover:bg-sidebar-accent aria-expanded:bg-sidebar-accent",
						collapsed && "justify-center",
					)}
				>
					<OrgLogo logo={activeOrganization?.logo} />
					{!collapsed && (
						<>
							<span className="flex min-w-0 flex-1 items-center gap-1.5">
								<span className="truncate">{activeOrganization?.name}</span>
								{haveValidLicense && (
									<Badge variant="blue" className="flex-none text-[11px]">
										Enterprise
									</Badge>
								)}
							</span>
							<ChevronsUpDown className="size-3.5 flex-none text-muted-foreground" />
						</>
					)}
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="w-80 p-0">
					<div className="flex flex-col gap-2 border-b border-border p-2">
						<div className="flex items-center justify-between pl-1.5">
							<span className="app-label">Organizations</span>
							{canCreateOrganization && (
								<Button
									variant="ghost"
									size="sm"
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
									<OrgLogo logo={org.logo} />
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
									and everything in it will be permanently deleted. This action
									cannot be undone.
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
		</>
	);
};

const OrgLogo = ({ logo }: { logo?: string | null }) => {
	const { config: whitelabeling } = useWhitelabeling();
	return (
		<span className="flex size-6 flex-none items-center justify-center rounded-sm border">
			<Logo
				className="size-5"
				logoUrl={logo || whitelabeling?.logoUrl || undefined}
				logoLightUrl={
					logo ? undefined : whitelabeling?.logoLightUrl || undefined
				}
			/>
		</span>
	);
};
