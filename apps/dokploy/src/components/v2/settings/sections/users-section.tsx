import { Link, useParams } from "@tanstack/react-router";
import copy from "copy-to-clipboard";
import { format, formatDistanceToNowStrict } from "date-fns";
import { MoreHorizontal, Search } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { AddInvitation } from "~/components/dashboard/settings/users/add-invitation";
import { AddUserPermissions } from "~/components/dashboard/settings/users/add-permissions";
import { ChangeRole } from "~/components/dashboard/settings/users/change-role";
import { RemoveUserDialog } from "~/components/dashboard/settings/users/project-assignments/remove-user-dialog";
import { ShowProjectAssignments } from "~/components/dashboard/settings/users/project-assignments/show-project-assignments";
import { SecuritySettings } from "~/components/dashboard/settings/users/security-settings";
import { ManageCustomRoles } from "~/components/proprietary/roles/manage-custom-roles";
import { AlertBlock } from "~/components/shared/alert-block";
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

type Tab = "members" | "invitations" | "access" | "roles" | "security";

export function UsersSection() {
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: members } = api.user.all.useQuery();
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
		{ id: "members", label: "Members", count: members?.length, visible: true },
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
		<div className="flex flex-col gap-6">
			<nav
				aria-label="Members sections"
				className="flex gap-0.5 overflow-x-auto border-b border-v2-line"
			>
				{visible.map((t) => (
					<Link
						key={t.id}
						to={
							t.id === "members" ? "/settings/$section" : "/settings/users/$tab"
						}
						params={{ section: "users", tab: t.id }}
						aria-current={t.id === active ? "page" : undefined}
						className={cn(
							"flex h-11 flex-none items-center gap-2 px-3 font-mono-v2 text-xs uppercase tracking-[0.08em] text-v2-muted transition-colors hover:text-v2-text",
							t.id === active &&
								"text-v2-text shadow-[inset_0_-1px_0_var(--v2-text)]",
						)}
					>
						{t.label}
						{t.count !== undefined && (
							<span className="text-v2-faint">{t.count}</span>
						)}
					</Link>
				))}
			</nav>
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

const TH = "v2-label border-b border-v2-line px-[18px] py-3 font-normal";
const TD = "border-b border-v2-hover px-[18px] py-3";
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
		<div className="flex flex-col gap-4">
			{!hasValidLicense && customRoleMembers > 0 && (
				<AlertBlock type="warning">
					{customRoleMembers === 1
						? "1 member is"
						: `${customRoleMembers} members are`}{" "}
					assigned to custom roles, which need a valid Enterprise license.
					Activate your license or move them to Admin or Member.
				</AlertBlock>
			)}
			<div className="flex items-center justify-between gap-4">
				<SearchField
					value={query}
					onChange={setQuery}
					placeholder="Search by name, email or role"
				/>
				{permissions?.member.create && <AddInvitation />}
			</div>
			<div className="overflow-x-auto rounded-lg border border-v2-line-2">
				<table className="w-full min-w-[640px] border-collapse text-sm">
					<thead>
						<tr className="text-left">
							<th className={TH}>Member</th>
							<th className={TH}>Role</th>
							<th className={TH}>Two-factor</th>
							<th className={TH}>Joined</th>
							<th className={TH}>
								<span className="sr-only">Actions</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{isPending && (
							<tr>
								<td
									colSpan={5}
									className="px-[18px] py-10 text-center text-v2-muted"
								>
									Loading members…
								</td>
							</tr>
						)}
						{!isPending && visibleMembers?.length === 0 && (
							<tr>
								<td
									colSpan={5}
									className="px-[18px] py-10 text-center text-v2-muted"
								>
									No members match "{query.trim()}".
								</td>
							</tr>
						)}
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
							const canSeeAllProjects =
								myRole === "owner" || myRole === "admin";
							const name =
								`${member.user.firstName ?? ""} ${member.user.lastName ?? ""}`.trim();
							const memberCompliance = complianceByUser.get(member.user.id);

							return (
								<tr
									key={member.id}
									className="transition-colors hover:bg-v2-row"
								>
									<td className={TD}>
										<div className="flex flex-col gap-0.5">
											<span className="flex items-center gap-2">
												<span className="font-semibold">
													{name || member.user.email}
												</span>
												{isMe && <span className="text-v2-faint">You</span>}
												{member.user.banned && (
													<span className="text-[12px] text-v2-err">
														Deactivated
													</span>
												)}
											</span>
											{name && (
												<span className="text-xs text-v2-faint">
													{member.user.email}
												</span>
											)}
										</div>
									</td>
									<td className={`${TD} capitalize text-v2-text-2`}>
										{member.role}
									</td>
									<td className={`${TD} text-[13px]`}>
										<TwoFactor
											enabled={!!member.user.twoFactorEnabled}
											compliance={memberCompliance}
											requirement={requirement}
										/>
									</td>
									<td className={`${TD} text-[13px] text-v2-muted`}>
										{formatDistanceToNowStrict(new Date(member.createdAt), {
											addSuffix: true,
										})}
									</td>
									<td className={`${TD} w-12 text-right`}>
										{(canChangeRole || canEditPermissions || canRemove) && (
											<DropdownMenu>
												<DropdownMenuTrigger
													aria-label={`Actions for ${member.user.email}`}
													className="inline-flex size-8 items-center justify-center rounded-md text-v2-muted hover:bg-v2-hover hover:text-v2-text"
												>
													<MoreHorizontal className="size-4" />
												</DropdownMenuTrigger>
												<DropdownMenuContent align="end">
													{canChangeRole && (
														<ChangeRole
															memberId={member.id}
															currentRole={member.role}
															userEmail={member.user.email}
														/>
													)}
													{canEditPermissions && (
														<AddUserPermissions
															userId={member.user.id}
															role={member.role}
														/>
													)}
													{canRemove && (
														<RemoveUserDialog
															memberId={member.id}
															userId={member.user.id}
															email={member.user.email}
															isCloud={!!isCloud}
															canSeeAllProjects={canSeeAllProjects}
														>
															<DropdownMenuItem
																className="cursor-pointer text-v2-err focus:text-v2-err"
																onSelect={(e) => e.preventDefault()}
															>
																{isCloud
																	? "Remove from organization"
																	: "Delete user"}
															</DropdownMenuItem>
														</RemoveUserDialog>
													)}
												</DropdownMenuContent>
											</DropdownMenu>
										)}
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
		</div>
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
		<label className="v2-field flex h-9 w-[280px] items-center gap-2.5 border px-3">
			<Search className="size-4 flex-none text-v2-muted" />
			<span className="sr-only">{placeholder}</span>
			<input
				type="search"
				value={value}
				onChange={(e) => onChange(e.target.value)}
				placeholder={placeholder}
				autoComplete="off"
				className="min-w-0 flex-1 bg-transparent text-v2-text outline-none placeholder:text-v2-faint [&::-webkit-search-cancel-button]:hidden"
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
	const { mutateAsync: removeInvitation } =
		api.organization.removeInvitation.useMutation();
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

	const remove = async (invitationId: string) => {
		await removeInvitation({ invitationId });
		toast.success("Invitation removed");
		refetch();
	};

	return (
		<div className="flex flex-col gap-4">
			<div className="flex items-center justify-between gap-4">
				<SearchField
					value={query}
					onChange={setQuery}
					placeholder="Search by email or role"
				/>
				<AddInvitation />
			</div>
			<div className="overflow-x-auto rounded-lg border border-v2-line-2">
				<table className="w-full min-w-[640px] border-collapse text-sm">
					<thead>
						<tr className="text-left">
							<th className={TH}>Email</th>
							<th className={TH}>Role</th>
							<th className={TH}>Status</th>
							<th className={TH}>Expires</th>
							<th className={TH}>
								<span className="sr-only">Actions</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{(isPending || rows?.length === 0) && (
							<tr>
								<td
									colSpan={5}
									className="px-[18px] py-10 text-center text-v2-muted"
								>
									{isPending
										? "Loading invitations…"
										: q
											? `No invitations match "${query.trim()}".`
											: "No invitations yet. Invite someone to join this organization."}
								</td>
							</tr>
						)}
						{rows?.map((invitation) => {
							const expiresAt = new Date(invitation.expiresAt);
							const expired = expiresAt <= new Date();
							const status =
								invitation.status === "pending" && expired
									? "expired"
									: invitation.status;
							const open = status === "pending";

							return (
								<tr
									key={invitation.id}
									className="transition-colors hover:bg-v2-row"
								>
									<td
										className={cn(
											TD,
											"font-semibold",
											!open && "text-v2-muted",
										)}
									>
										{invitation.email}
									</td>
									<td className={`${TD} capitalize text-v2-text-2`}>
										{invitation.role}
									</td>
									<td className={`${TD} text-[13px]`}>
										<span
											className={cn(
												"inline-flex items-center gap-1.5 capitalize",
												open ? "text-v2-text-2" : "text-v2-faint",
											)}
										>
											<span
												className={cn(
													"size-1.5 rounded-full",
													open
														? "bg-v2-warn"
														: status === "accepted"
															? "bg-v2-ok"
															: "bg-v2-faint",
												)}
											/>
											{status}
										</span>
									</td>
									<td
										className={`${TD} text-[13px] text-v2-muted`}
										title={format(expiresAt, "PPpp")}
									>
										{formatDistanceToNowStrict(expiresAt, { addSuffix: true })}
									</td>
									<td className={`${TD} w-12 text-right`}>
										<DropdownMenu>
											<DropdownMenuTrigger
												aria-label={`Actions for ${invitation.email}`}
												className="inline-flex size-8 items-center justify-center rounded-md text-v2-muted hover:bg-v2-hover hover:text-v2-text"
											>
												<MoreHorizontal className="size-4" />
											</DropdownMenuTrigger>
											<DropdownMenuContent align="end">
												{open && (
													<DropdownMenuItem
														className="cursor-pointer"
														onSelect={() => {
															copy(
																`${window.location.origin}/invitation?token=${invitation.id}`,
															);
															toast.success("Invitation link copied");
														}}
													>
														Copy invitation link
													</DropdownMenuItem>
												)}
												{open && (
													<DropdownMenuItem
														className="cursor-pointer"
														onSelect={() => cancel(invitation.id)}
													>
														Cancel invitation
													</DropdownMenuItem>
												)}
												<DropdownMenuItem
													className="cursor-pointer text-v2-err focus:text-v2-err"
													onSelect={() => remove(invitation.id)}
												>
													Remove
												</DropdownMenuItem>
											</DropdownMenuContent>
										</DropdownMenu>
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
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

	let label: ReactNode = enabled ? "Enabled" : "Off";
	if (compliance && !compliance.hasPasswordAccount) label = "SSO";

	return (
		<span className="flex flex-col gap-0.5">
			<span className={enabled ? "text-v2-text-2" : "text-v2-muted"}>
				{label}
			</span>
			{compliance && !compliant && (
				<span className="text-xs text-v2-warn">
					Not compliant
					{compliance.apiKeysCount > 0 &&
						` · ${compliance.apiKeysCount} API key${compliance.apiKeysCount === 1 ? "" : "s"}`}
				</span>
			)}
		</span>
	);
}
