import { format } from "date-fns";
import { Loader2, MoreHorizontal, Users } from "lucide-react";
import { AlertBlock } from "~/components/shared/alert-block";
import { RoleBadge } from "~/components/shared/user-picker";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "~/components/ui/table";
import { api } from "~/utils/api";
import { AddUserPermissions } from "./add-permissions";
import { ChangeRole } from "./change-role";
import { RemoveUserDialog } from "./project-assignments/remove-user-dialog";

export const ShowUsers = () => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data, isPending } = api.user.all.useQuery();
	const { data: activeOrganization } = api.organization.active.useQuery();
	const { data: compliance } = api.organization.signInCompliance.useQuery();
	const complianceByUser = new Map(compliance?.map((c) => [c.userId, c]));
	const signInRequirement = activeOrganization?.signInRequirement ?? "none";
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: hasValidLicense } =
		api.licenseKey.haveValidLicenseKey.useQuery();

	const { data: session } = api.user.session.useQuery();

	const FREE_ROLES = ["owner", "admin", "member"];
	const membersWithCustomRoles = data?.filter(
		(member) => !FREE_ROLES.includes(member.role),
	);
	const hasCustomRolesWithoutLicense =
		!hasValidLicense && (membersWithCustomRoles?.length ?? 0) > 0;

	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar  p-1.5 sm:p-2.5 rounded-xl  max-w-5xl mx-auto">
				<div className="rounded-xl bg-background shadow-md ">
					<CardHeader className="">
						<CardTitle className="text-xl flex flex-row gap-2">
							<Users className="size-6 text-muted-foreground self-center" />
							Users
						</CardTitle>
						<CardDescription>
							Add your users to your Dokploy account.
						</CardDescription>
					</CardHeader>
					<CardContent className="px-3 sm:px-6 space-y-2 py-8 border-t">
						{isPending ? (
							<div className="flex flex-row gap-2 items-center justify-center text-sm text-muted-foreground min-h-[25vh]">
								<span>Loading...</span>
								<Loader2 className="animate-spin size-4" />
							</div>
						) : (
							<>
								{data?.length === 0 ? (
									<div className="flex flex-col items-center gap-3  min-h-[25vh] justify-center">
										<Users className="size-8 self-center text-muted-foreground" />
										<span className="text-base text-muted-foreground">
											Invite users to your Dokploy account
										</span>
									</div>
								) : (
									<div className="flex flex-col gap-4  min-h-[25vh]">
										{hasCustomRolesWithoutLicense && (
											<AlertBlock type="warning">
												You have{" "}
												{membersWithCustomRoles?.length === 1
													? "1 user"
													: `${membersWithCustomRoles?.length} users`}{" "}
												assigned to custom roles. Custom roles will not work
												without a valid Enterprise license. Please activate your
												license or change these users to a free role (Admin or
												Member).
											</AlertBlock>
										)}
										<Table>
											<TableHeader>
												<TableRow>
													<TableHead className="w-[100px]">Email</TableHead>
													<TableHead className="text-center">Role</TableHead>
													<TableHead className="text-center">Status</TableHead>
													<TableHead className="text-center">2FA</TableHead>

													<TableHead className="text-center">
														Created At
													</TableHead>
													<TableHead className="text-right">Actions</TableHead>
												</TableRow>
											</TableHeader>
											<TableBody>
												{data?.map((member) => {
													const currentUserRole = data?.find(
														(m) => m.user.id === session?.user?.id,
													)?.role;

													// Owner never has "Edit Permissions" (they're absolute owner)
													// Other users can edit permissions if target is not themselves and target is a member/custom role
													const isStaticAdminOrOwner =
														member.role === "owner" || member.role === "admin";
													const canEditPermissions =
														!isStaticAdminOrOwner &&
														member.user.id !== session?.user?.id;

													// Can change role based on hierarchy:
													// - Owner: Can change anyone's role (except themselves and other owners)
													// - Admin: Can only change member/custom roles (not other admins or owners)
													// - Owner role is nontransferable
													const canChangeRole =
														member.role !== "owner" &&
														member.user.id !== session?.user?.id &&
														(currentUserRole === "owner" ||
															(currentUserRole === "admin" &&
																member.role !== "admin"));

													const canDeleteMember =
														permissions?.member.delete ?? false;

													// Self-hosted: "Delete User" removes the user entirely
													// Cloud: "Unlink User" removes from the organization only
													const canRemove =
														member.role !== "owner" &&
														member.user.id !== session?.user?.id &&
														(currentUserRole === "owner" ||
															(currentUserRole === "admin" &&
																member.role !== "admin") ||
															(canDeleteMember && !isStaticAdminOrOwner));

													const canDelete = canRemove && !isCloud;
													const canUnlink = canRemove && !!isCloud;
													// Only owners and admins see every project, so only they get the project list.
													const canManageRemoval =
														currentUserRole === "owner" ||
														currentUserRole === "admin";

													const hasAnyAction =
														canEditPermissions ||
														canChangeRole ||
														canDelete ||
														canUnlink;

													return (
														<TableRow key={member.id}>
															<TableCell className="w-[100px]">
																{member.user.email}
																{member.user.id === session?.user?.id && (
																	<span className="text-muted-foreground ml-1">
																		(You)
																	</span>
																)}
															</TableCell>
															<TableCell className="text-center">
																<RoleBadge role={member.role} />
															</TableCell>
															<TableCell className="text-center">
																<Badge
																	variant={
																		member.user.banned
																			? "destructive"
																			: "outline"
																	}
																>
																	{member.user.banned
																		? "Deactivated"
																		: "Active"}
																</Badge>
															</TableCell>
															<TableCell className="text-center">
																<TwoFactorCell
																	twoFactorEnabled={
																		!!member.user.twoFactorEnabled
																	}
																	compliance={complianceByUser.get(
																		member.user.id,
																	)}
																	requirement={signInRequirement}
																/>
															</TableCell>
															<TableCell className="text-center">
																<span className="text-sm text-muted-foreground">
																	{format(new Date(member.createdAt), "PPpp")}
																</span>
															</TableCell>

															<TableCell className="text-right flex justify-end">
																{hasAnyAction ? (
																	<DropdownMenu>
																		<DropdownMenuTrigger asChild>
																			<Button
																				variant="ghost"
																				className="h-8 w-8 p-0"
																			>
																				<span className="sr-only">
																					Open menu
																				</span>
																				<MoreHorizontal className="h-4 w-4" />
																			</Button>
																		</DropdownMenuTrigger>
																		<DropdownMenuContent align="end">
																			<DropdownMenuLabel>
																				Actions
																			</DropdownMenuLabel>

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

																			{canDelete && (
																				<RemoveUserDialog
																					memberId={member.id}
																					userId={member.user.id}
																					email={member.user.email}
																					isCloud={false}
																					canSeeAllProjects={canManageRemoval}
																				>
																					<DropdownMenuItem
																						className="w-full cursor-pointer text-red-500 hover:text-red-600!"
																						onSelect={(e) => e.preventDefault()}
																					>
																						Delete User
																					</DropdownMenuItem>
																				</RemoveUserDialog>
																			)}

																			{canUnlink && (
																				<RemoveUserDialog
																					memberId={member.id}
																					userId={member.user.id}
																					email={member.user.email}
																					isCloud
																					canSeeAllProjects={canManageRemoval}
																				>
																					<DropdownMenuItem
																						className="w-full cursor-pointer text-red-500 hover:text-red-600!"
																						onSelect={(e) => e.preventDefault()}
																					>
																						Unlink User
																					</DropdownMenuItem>
																				</RemoveUserDialog>
																			)}
																		</DropdownMenuContent>
																	</DropdownMenu>
																) : (
																	<Button
																		variant="ghost"
																		className="h-8 w-8 p-0"
																		disabled
																	>
																		<span className="sr-only">
																			No actions available
																		</span>
																		<MoreHorizontal className="h-4 w-4 text-muted-foreground" />
																	</Button>
																)}
															</TableCell>
														</TableRow>
													);
												})}
											</TableBody>
										</Table>
									</div>
								)}
							</>
						)}
					</CardContent>
				</div>
			</Card>
		</div>
	);
};

const TwoFactorCell = ({
	twoFactorEnabled,
	compliance,
	requirement,
}: {
	twoFactorEnabled: boolean;
	compliance?: {
		hasPasswordAccount: boolean;
		meetsTwoFactor: boolean;
		meetsPasskey: boolean;
		apiKeysCount: number;
	};
	requirement: string;
}) => {
	const label =
		compliance && !compliance.hasPasswordAccount
			? "No password (SSO/social)"
			: twoFactorEnabled
				? "Enabled"
				: "Disabled";
	const compliant =
		requirement === "two_factor"
			? compliance?.meetsTwoFactor
			: requirement === "passkey"
				? compliance?.meetsPasskey
				: true;

	return (
		<div className="flex flex-col items-center gap-1">
			<span>{label}</span>
			{compliance && !compliant && (
				<Badge variant="destructive">
					Not compliant
					{compliance.apiKeysCount > 0
						? ` · ${compliance.apiKeysCount} API key${compliance.apiKeysCount === 1 ? "" : "s"}`
						: ""}
				</Badge>
			)}
		</div>
	);
};
