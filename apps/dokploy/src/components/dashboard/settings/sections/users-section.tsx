import { Link, useParams } from "@tanstack/react-router";
import { format, formatDistanceToNowStrict } from "date-fns";
import {
	Ban,
	Copy,
	Mail,
	MoreVertical,
	Search,
	Trash2,
	UserMinus,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { AddInvitation } from "~/components/dashboard/settings/users/add-invitation";
import { AddUserPermissions } from "~/components/dashboard/settings/users/add-permissions";
import { ChangeRole } from "~/components/dashboard/settings/users/change-role";
import {
	copyInvitationLink,
	InvitationLinkDialog,
} from "~/components/dashboard/settings/users/invitation-link-dialog";
import { RemoveUserDialog } from "~/components/dashboard/settings/users/project-assignments/remove-user-dialog";
import { ShowProjectAssignments } from "~/components/dashboard/settings/users/project-assignments/show-project-assignments";
import { SecuritySettings } from "~/components/dashboard/settings/users/security-settings";
import { ManageCustomRoles } from "~/components/proprietary/roles/manage-custom-roles";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { centerInTabBar, TAB_BAR, tabItem } from "~/components/shared/tab-bar";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { authClient } from "~/lib/auth-client";
import { withSensitiveVerification } from "~/lib/sensitive-action";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

const ROW_MENU_BUTTON =
	"inline-flex size-9 items-center justify-center rounded-md border border-border bg-input/30 text-muted-foreground hover:bg-accent hover:text-foreground";

type Tab = "members" | "invitations" | "access" | "roles" | "security";

export function UsersSection() {
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canReadMembers = !!permissions?.member.read;
	const { data: members } = api.user.all.useQuery(undefined, {
		enabled: canReadMembers,
	});
	const { data: invitations } = api.organization.allInvitations.useQuery(
		undefined,
		{ enabled: !!permissions?.member.create },
	);
	const isOwner = auth?.role === "owner";
	const isOwnerOrAdmin = isOwner || auth?.role === "admin";
	const { tab } = useParams({ strict: false }) as { tab?: string };

	const pendingInvitations = invitations?.filter(
		(invitation) =>
			invitation.status === "pending" &&
			new Date(invitation.expiresAt) > new Date(),
	).length;

	const tabs: { id: Tab; label: string; count?: number; visible: boolean }[] = [
		{
			id: "members",
			label: "Members",
			count: members?.length,
			visible: canReadMembers,
		},
		{
			id: "invitations",
			label: "Invitations",
			count: pendingInvitations || undefined,
			visible: !!permissions?.member.create,
		},
		{ id: "access", label: "Project access", visible: isOwnerOrAdmin },
		{ id: "roles", label: "Roles", visible: isOwnerOrAdmin },
		{ id: "security", label: "Security", visible: isOwner },
	];
	const visible = tabs.filter((t) => t.visible);
	const active = visible.find((t) => t.id === tab)?.id ?? "members";

	return (
		<div className="flex flex-col gap-4">
			{visible.length > 1 && (
				<nav aria-label="Members sections" className={TAB_BAR}>
					{visible.map((t) => (
						<Link
							key={t.id}
							to={
								t.id === "members"
									? "/settings/$section"
									: "/settings/users/$tab"
							}
							params={{ section: "users", tab: t.id }}
							activeOptions={{ exact: true }}
							aria-current={t.id === active ? "page" : undefined}
							ref={t.id === active ? centerInTabBar : undefined}
							className={tabItem(t.id === active)}
						>
							{t.label}
							{t.count !== undefined && (
								<span className="tabular-nums text-muted-foreground/70">
									{t.count}
								</span>
							)}
						</Link>
					))}
				</nav>
			)}
			<div key={active}>
				{active === "members" && <MembersTable />}
				{active === "invitations" && <InvitationsTable />}
				{active === "access" && <ShowProjectAssignments />}
				{active === "roles" && <ManageCustomRoles />}
				{active === "security" && <SecuritySettings />}
			</div>
		</div>
	);
}

const FREE_ROLES = ["owner", "admin", "member"];

function MembersTable() {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: members, isPending } = api.user.all.useQuery();
	const { data: session } = api.user.session.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: activeOrganization } = api.organization.active.useQuery();
	const { data: compliance } = api.organization.signInCompliance.useQuery();
	const { data: hasValidLicense } =
		api.licenseKey.haveValidLicenseKey.useQuery();

	const complianceByUser = new Map(compliance?.map((c) => [c.userId, c]));
	const requirement = activeOrganization?.signInRequirement ?? "none";
	const myId = session?.user?.id;
	const myRole = members?.find((m) => m.user.id === myId)?.role;
	const customRoleMembers =
		members?.filter((m) => !FREE_ROLES.includes(m.role)).length ?? 0;
	const [query, setQuery] = useState("");
	const q = query.trim().toLowerCase();
	const visibleMembers = members?.filter(
		(m) =>
			!q ||
			[m.user.email, m.user.firstName, m.user.lastName, m.role]
				.filter(Boolean)
				.some((field) => field?.toLowerCase().includes(q)),
	);

	return (
		<div className="flex flex-col gap-3">
			{!hasValidLicense && customRoleMembers > 0 && (
				<p className="text-xs text-yellow-600 dark:text-yellow-500">
					{customRoleMembers === 1
						? "1 member has"
						: `${customRoleMembers} members have`}{" "}
					a custom role, which needs an Enterprise license. Activate it or move
					them to Admin or Member.
				</p>
			)}
			<div className="flex items-center justify-between gap-4">
				<SearchField
					value={query}
					onChange={setQuery}
					placeholder="Search by name, email or role"
				/>
				{permissions?.member.create && <AddInvitation />}
			</div>
			{isPending ? (
				<ListLoader rows={5} />
			) : visibleMembers?.length === 0 ? (
				<p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
					No members match "{query.trim()}".
				</p>
			) : (
				<RowList>
					{visibleMembers?.map((member) => {
						const isMe = member.user.id === myId;
						const isStaticAdminOrOwner =
							member.role === "owner" || member.role === "admin";
						const canEditPermissions = !isStaticAdminOrOwner && !isMe;
						const canChangeRole =
							member.role !== "owner" &&
							!isMe &&
							(myRole === "owner" ||
								(myRole === "admin" && member.role !== "admin"));
						const canRemove =
							member.role !== "owner" &&
							!isMe &&
							(myRole === "owner" ||
								(myRole === "admin" && member.role !== "admin") ||
								(!!permissions?.member.delete && !isStaticAdminOrOwner));
						const canSeeAllProjects = myRole === "owner" || myRole === "admin";
						const name =
							`${member.user.firstName ?? ""} ${member.user.lastName ?? ""}`.trim();

						return (
							<Row
								key={member.id}
								dimmed={!!member.user.banned}
								title={
									<>
										<span className="truncate">
											{name || member.user.email}
										</span>
										{isMe && (
											<span className="text-xs font-normal text-muted-foreground/70">
												You
											</span>
										)}
										{member.user.banned && (
											<StatusPill tone="error">Deactivated</StatusPill>
										)}
									</>
								}
								meta={
									<>
										{name && `${member.user.email} · `}
										joined{" "}
										{formatDistanceToNowStrict(new Date(member.createdAt), {
											addSuffix: true,
										})}
									</>
								}
								status={
									<span className="flex shrink-0 items-center gap-2">
										<TwoFactor
											enabled={!!member.user.twoFactorEnabled}
											compliance={complianceByUser.get(member.user.id)}
											requirement={requirement}
										/>
										<span className="inline-flex h-6 w-20 items-center justify-center rounded-md border border-border px-2 text-xs capitalize text-foreground/85">
											<span className="truncate">{member.role}</span>
										</span>
									</span>
								}
								actions={
									<span className="flex size-9 items-center justify-center">
										{(canChangeRole || canEditPermissions || canRemove) && (
											<MemberMenu>
												{(closeMenu) => (
													<>
														<DropdownMenuTrigger
															aria-label={`Actions for ${member.user.email}`}
															className={ROW_MENU_BUTTON}
														>
															<MoreVertical className="size-4" />
														</DropdownMenuTrigger>
														<DropdownMenuContent align="end">
															{canChangeRole && (
																<ChangeRole
																	memberId={member.id}
																	currentRole={member.role}
																	userEmail={member.user.email}
																	onClose={closeMenu}
																/>
															)}
															{canEditPermissions && (
																<AddUserPermissions
																	userId={member.user.id}
																	role={member.role}
																	onClose={closeMenu}
																/>
															)}
															{canRemove && (
																<RemoveUserDialog
																	memberId={member.id}
																	userId={member.user.id}
																	email={member.user.email}
																	isCloud={!!isCloud}
																	canSeeAllProjects={canSeeAllProjects}
																	onClose={closeMenu}
																>
																	<DropdownMenuItem
																		variant="destructive"
																		className="cursor-pointer"
																		onSelect={(e) => e.preventDefault()}
																	>
																		<UserMinus />
																		{isCloud
																			? "Remove from organization"
																			: "Delete user"}
																	</DropdownMenuItem>
																</RemoveUserDialog>
															)}
														</DropdownMenuContent>
													</>
												)}
											</MemberMenu>
										)}
									</span>
								}
							/>
						);
					})}
				</RowList>
			)}
		</div>
	);
}

// The role/permission dialogs live inside the menu, so it has to stay open
// while they are; close it once they close or it lingers as a blocking layer.
function MemberMenu({
	children,
}: {
	children: (closeMenu: () => void) => ReactNode;
}) {
	const [open, setOpen] = useState(false);
	return (
		<DropdownMenu open={open} onOpenChange={setOpen}>
			{children(() => setOpen(false))}
		</DropdownMenu>
	);
}

function SearchField({
	value,
	onChange,
	placeholder,
}: {
	value: string;
	onChange: (value: string) => void;
	placeholder: string;
}) {
	return (
		<label className="app-field flex h-8 min-w-0 flex-1 items-center sm:max-w-[260px] gap-2 border px-2.5 text-sm">
			<Search className="size-3.5 flex-none text-muted-foreground" />
			<span className="sr-only">{placeholder}</span>
			<input
				type="search"
				value={value}
				onChange={(e) => onChange(e.target.value)}
				placeholder={placeholder}
				autoComplete="off"
				className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
			/>
		</label>
	);
}

function InvitationsTable() {
	const {
		data: invitations,
		isPending,
		refetch,
	} = api.organization.allInvitations.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { mutateAsync: inviteMember } =
		api.organization.inviteMember.useMutation();
	const { mutateAsync: removeInvitation } =
		api.organization.removeInvitation.useMutation();
	const [newInvitation, setNewInvitation] = useState<{
		id: string;
		email: string;
	} | null>(null);
	const [linkOpen, setLinkOpen] = useState(false);
	const [query, setQuery] = useState("");
	const q = query.trim().toLowerCase();
	const rows = invitations
		?.filter(
			(i) => !q || i.email.toLowerCase().includes(q) || !!i.role?.includes(q),
		)
		.sort(
			(a, b) =>
				Number(b.status === "pending") - Number(a.status === "pending") ||
				new Date(b.expiresAt).getTime() - new Date(a.expiresAt).getTime(),
		);

	const cancel = async (invitationId: string) => {
		const result = await withSensitiveVerification(() =>
			authClient.organization.cancelInvitation({ invitationId }),
		);
		if (result.error) {
			toast.error(result.error.message);
			return;
		}
		toast.success("Invitation canceled");
		refetch();
	};

	const inviteAgain = async (email: string, role: string) => {
		try {
			const created = await inviteMember({ email, role });
			toast.success("Invitation created");
			// Cloud emails the link; self-hosted admins have to share it themselves.
			if (!isCloud && created) {
				setNewInvitation(created);
				setLinkOpen(true);
			}
		} catch (error) {
			toast.error("Couldn't invite again", {
				description: error instanceof Error ? error.message : undefined,
			});
		}
		refetch();
	};

	const remove = async (invitationId: string) => {
		await removeInvitation({ invitationId });
		toast.success("Invitation removed");
		refetch();
	};

	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center justify-between gap-4">
				<SearchField
					value={query}
					onChange={setQuery}
					placeholder="Search by email or role"
				/>
				<AddInvitation />
			</div>
			{newInvitation && (
				<InvitationLinkDialog
					invitation={newInvitation}
					open={linkOpen}
					onOpenChange={setLinkOpen}
				/>
			)}
			{isPending ? (
				<ListLoader />
			) : rows?.length === 0 && !q ? (
				<EmptyState
					icon={Mail}
					title="No invitations"
					description="Pending invitations to your organization show up here."
				/>
			) : rows?.length === 0 ? (
				<p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
					No invitations match "{query.trim()}".
				</p>
			) : (
				<RowList>
					{rows?.map((invitation) => {
						const expiresAt = new Date(invitation.expiresAt);
						const expired = expiresAt <= new Date();
						const status =
							invitation.status === "pending" && expired
								? "expired"
								: invitation.status;
						const open = status === "pending";

						return (
							<Row
								key={invitation.id}
								dimmed={!open}
								title={<span className="truncate">{invitation.email}</span>}
								meta={
									<span title={format(expiresAt, "PPpp")}>
										{expired ? "expired" : "expires"}{" "}
										{formatDistanceToNowStrict(expiresAt, { addSuffix: true })}
									</span>
								}
								status={
									<span className="flex shrink-0 items-center gap-2">
										<StatusPill
											tone={
												open
													? "warning"
													: status === "accepted"
														? "success"
														: "muted"
											}
										>
											<span className="capitalize">{status}</span>
										</StatusPill>
										<span className="inline-flex h-6 w-20 items-center justify-center rounded-md border border-border px-2 text-xs capitalize text-foreground/85">
											<span className="truncate">{invitation.role}</span>
										</span>
									</span>
								}
								actions={
									<DropdownMenu>
										<DropdownMenuTrigger
											aria-label={`Actions for ${invitation.email}`}
											className={ROW_MENU_BUTTON}
										>
											<MoreVertical className="size-4" />
										</DropdownMenuTrigger>
										<DropdownMenuContent align="end">
											{open && (
												<DropdownMenuItem
													className="cursor-pointer"
													onSelect={() => copyInvitationLink(invitation.id)}
												>
													<Copy />
													Copy invitation link
												</DropdownMenuItem>
											)}
											{open && (
												<DropdownMenuItem
													className="cursor-pointer"
													onSelect={() => cancel(invitation.id)}
												>
													<Ban />
													Cancel invitation
												</DropdownMenuItem>
											)}
											{status === "expired" && (
												<DropdownMenuItem
													className="cursor-pointer"
													onSelect={() =>
														inviteAgain(
															invitation.email,
															invitation.role ?? "member",
														)
													}
												>
													Invite again
												</DropdownMenuItem>
											)}
											<DropdownMenuItem
												variant="destructive"
												className="cursor-pointer"
												onSelect={() => remove(invitation.id)}
											>
												<Trash2 />
												Remove invitation
											</DropdownMenuItem>
										</DropdownMenuContent>
									</DropdownMenu>
								}
							/>
						);
					})}
				</RowList>
			)}
		</div>
	);
}

function TwoFactor({
	enabled,
	compliance,
	requirement,
}: {
	enabled: boolean;
	compliance?: {
		hasPasswordAccount: boolean;
		meetsTwoFactor: boolean;
		meetsPasskey: boolean;
		apiKeysCount: number;
	};
	requirement: string;
}) {
	const compliant =
		requirement === "two_factor"
			? compliance?.meetsTwoFactor
			: requirement === "passkey"
				? compliance?.meetsPasskey
				: true;

	const sso = compliance && !compliance.hasPasswordAccount;
	const apiKeys = compliance?.apiKeysCount ?? 0;

	if (compliance && !compliant) {
		return (
			<span
				className="text-xs text-yellow-600 dark:text-yellow-500 max-sm:hidden"
				title={
					apiKeys > 0
						? `${apiKeys} API key${apiKeys === 1 ? "" : "s"}`
						: undefined
				}
			>
				Not compliant
			</span>
		);
	}

	return (
		<span
			className={cn(
				"text-xs max-sm:hidden",
				enabled ? "text-foreground/85" : "text-muted-foreground/70",
			)}
		>
			{sso ? "SSO" : enabled ? "2FA" : "No 2FA"}
		</span>
	);
}
