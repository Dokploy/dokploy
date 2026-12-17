import { db } from "@dokploy/server/db";
import {
	computeSignInBlock,
	countActiveApiKeysByUser,
	deleteOrganization,
	findCloudServersByOrg,
	getWebServerSettings,
	hasValidLicense,
	IS_CLOUD,
	PASSKEY_REQUIRED,
	sendInvitationEmail,
	TWO_FACTOR_REQUIRED,
	withInstanceOwnerLock,
} from "@dokploy/server/index";
import { MAX_ORGANIZATION_MEMBERSHIP_LIMIT } from "@dokploy/server/utils/organization-membership-limit";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, exists, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { z } from "zod";
import { audit } from "@/server/api/utils/audit";
import {
	assertMemberLimit,
	assertOrganizationLimit,
} from "@/server/api/utils/plan-limits";
import {
	account,
	invitation,
	member,
	organization,
	organizationRole,
	passkey,
	ssoProvider,
	user,
} from "@/server/db/schema";
import {
	assertSignInRequirementForOrganization,
	createTRPCRouter,
	protectedProcedure,
	requireSensitiveVerification,
	withPermission,
} from "../trpc";

const membershipLimitSchema = z
	.number()
	.int()
	.min(1)
	.max(MAX_ORGANIZATION_MEMBERSHIP_LIMIT);

export const organizationRouter = createTRPCRouter({
	create: protectedProcedure
		.input(
			z.object({
				name: z.string().min(1),
				logo: z.string().optional(),
				membershipLimit: membershipLimitSchema.optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			if (IS_CLOUD) {
				await assertOrganizationLimit(ctx.user.id);
			}

			const insertOrganization = async (
				executor: Pick<typeof db, "insert" | "query">,
			) => {
				const created = await executor
					.insert(organization)
					.values({
						...input,
						slug: nanoid(),
						createdAt: new Date(),
						ownerId: ctx.user.id,
					})
					.returning()
					.then((res) => res[0]);

				if (!created) {
					throw new TRPCError({
						code: "INTERNAL_SERVER_ERROR",
						message: "Failed to create organization",
					});
				}

				// Check if this is the user's first organization
				const existingMemberships = await executor.query.member.findMany({
					where: eq(member.userId, ctx.user.id),
				});

				await executor.insert(member).values({
					organizationId: created.id,
					role: "owner",
					createdAt: new Date(),
					userId: ctx.user.id,
				});
				return created;
			};

			// Shares the instance owner lock so a transfer can't miss this organization.
			const result = IS_CLOUD
				? await insertOrganization(db)
				: await withInstanceOwnerLock(
						"share",
						async ({ tx, instanceOwnerId }) => {
							if (instanceOwnerId !== ctx.user.id) {
								throw new TRPCError({
									code: "FORBIDDEN",
									message: "Only the instance owner can create an organization",
								});
							}
							return insertOrganization(tx);
						},
					);

			await audit(ctx, {
				action: "create",
				resourceType: "organization",
				resourceId: result.id,
				resourceName: result.name,
			});
			return result;
		}),
	all: protectedProcedure.query(async ({ ctx }) => {
		const memberResult = await db.query.organization.findMany({
			where: (organization) =>
				exists(
					db
						.select()
						.from(member)
						.where(
							and(
								eq(member.organizationId, organization.id),
								eq(member.userId, ctx.user.id),
							),
						),
				),
			with: {
				members: {
					where: eq(member.userId, ctx.user.id),
					columns: {
						accessedProjects: false,
						accessedEnvironments: false,
						accessedServices: false,
					},
				},
			},
		});
		return memberResult;
	}),
	one: protectedProcedure
		.input(
			z.object({
				organizationId: z.string(),
			}),
		)
		.query(async ({ ctx, input }) => {
			// Verify user is a member of this organization
			const userMember = await db.query.member.findFirst({
				where: and(
					eq(member.organizationId, input.organizationId),
					eq(member.userId, ctx.user.id),
				),
			});

			if (!userMember) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "You are not a member of this organization",
				});
			}

			await assertSignInRequirementForOrganization(ctx, input.organizationId);

			return await db.query.organization.findFirst({
				where: eq(organization.id, input.organizationId),
			});
		}),
	update: protectedProcedure
		.input(
			z.object({
				organizationId: z.string(),
				name: z.string().min(1),
				logo: z.string().optional(),
				defaultRole: z.string().min(1).nullable().optional(),
				membershipLimit: membershipLimitSchema.optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			// First, verify the organization exists
			const org = await db.query.organization.findFirst({
				where: eq(organization.id, input.organizationId),
			});

			if (!org) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Organization not found",
				});
			}

			// Verify user is a member of this organization
			const userMember = await db.query.member.findFirst({
				where: and(
					eq(member.organizationId, input.organizationId),
					eq(member.userId, ctx.user.id),
				),
			});

			if (!userMember) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "You are not a member of this organization",
				});
			}

			await assertSignInRequirementForOrganization(ctx, input.organizationId);

			// Only owners can update the organization
			// Verify the user is either the organization owner or has the owner role
			const isOwner =
				org.ownerId === ctx.user.id || userMember.role === "owner";

			if (!isOwner) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the organization owner can update it",
				});
			}

			if (input.defaultRole !== undefined && input.defaultRole !== null) {
				if (input.defaultRole === "owner") {
					throw new TRPCError({
						code: "FORBIDDEN",
						message: "Cannot set owner as the default role",
					});
				}

				if (!["admin", "member"].includes(input.defaultRole)) {
					const customRole = await db.query.organizationRole.findFirst({
						where: and(
							eq(organizationRole.organizationId, input.organizationId),
							eq(organizationRole.role, input.defaultRole),
						),
					});

					if (!customRole) {
						throw new TRPCError({
							code: "NOT_FOUND",
							message: `Role "${input.defaultRole}" not found`,
						});
					}

					if (!(await hasValidLicense(input.organizationId))) {
						throw new TRPCError({
							code: "FORBIDDEN",
							message:
								"Setting a custom role as default requires a valid enterprise license",
						});
					}
				}
			}

			const result = await db
				.update(organization)
				.set({
					name: input.name,
					logo: input.logo,
					...(input.defaultRole !== undefined && {
						defaultRole: input.defaultRole,
					}),
					...(input.membershipLimit !== undefined && {
						membershipLimit: input.membershipLimit,
					}),
				})
				.where(eq(organization.id, input.organizationId))
				.returning();
			await audit(ctx, {
				action: "update",
				resourceType: "organization",
				resourceId: input.organizationId,
				resourceName: input.name,
			});
			return result[0];
		}),
	updateSensitiveActionVerification: protectedProcedure
		.use(requireSensitiveVerification)
		.input(z.object({ enabled: z.boolean() }))
		.mutation(async ({ ctx, input }) => {
			const organizationId = ctx.session.activeOrganizationId;
			const userMember = await db.query.member.findFirst({
				where: and(
					eq(member.organizationId, organizationId),
					eq(member.userId, ctx.user.id),
				),
				with: {
					organization: { columns: { ownerId: true, signInRequirement: true } },
				},
			});

			if (
				!userMember ||
				(userMember.role !== "owner" &&
					userMember.organization.ownerId !== ctx.user.id)
			) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the organization owner can change this setting",
				});
			}

			await db
				.update(organization)
				.set({ requireSensitiveActionVerification: input.enabled })
				.where(eq(organization.id, organizationId));

			await audit(ctx, {
				action: "update",
				resourceType: "organization",
				resourceName: "sensitive-action-verification",
			});
			return true;
		}),
	updateSignInRequirement: protectedProcedure
		.use(requireSensitiveVerification)
		.input(z.object({ requirement: z.enum(["none", "two_factor", "passkey"]) }))
		.mutation(async ({ ctx, input }) => {
			const organizationId = ctx.session.activeOrganizationId;
			const userMember = await db.query.member.findFirst({
				where: and(
					eq(member.organizationId, organizationId),
					eq(member.userId, ctx.user.id),
				),
				with: {
					organization: { columns: { ownerId: true, signInRequirement: true } },
				},
			});

			if (
				!userMember ||
				(userMember.role !== "owner" &&
					userMember.organization.ownerId !== ctx.user.id)
			) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the organization owner can change this setting",
				});
			}

			// The owner must already meet the new requirement, or they would lock themselves out.
			const ownerBlock = await computeSignInBlock({
				requirement: input.requirement,
				organizationId,
				user: ctx.user,
				session: ctx.session,
				isApiKeyRequest: false,
			});
			if (ownerBlock === TWO_FACTOR_REQUIRED) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Enable two-factor authentication on your account first.",
				});
			}
			if (ownerBlock === PASSKEY_REQUIRED) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						"Sign in with a passkey or with this organization's SSO first.",
				});
			}

			await db
				.update(organization)
				.set({ signInRequirement: input.requirement })
				.where(eq(organization.id, organizationId));

			await audit(ctx, {
				action: "update",
				resourceType: "organization",
				resourceName: "sign-in-requirement",
				resourceId: organizationId,
				metadata: {
					before: userMember.organization.signInRequirement,
					after: input.requirement,
				},
			});
			return true;
		}),
	signInCompliance: withPermission("member", "read").query(async ({ ctx }) => {
		const organizationId = ctx.session.activeOrganizationId;
		const settings = IS_CLOUD ? null : await getWebServerSettings();
		const passwordSignInDisabled = !!settings?.enforceSSO;

		const members = await db.query.member.findMany({
			where: eq(member.organizationId, organizationId),
			columns: { userId: true },
			with: { user: { columns: { email: true, twoFactorEnabled: true } } },
		});
		const userIds = members.map((m) => m.userId);
		const accounts = userIds.length
			? await db.query.account.findMany({
					where: inArray(account.userId, userIds),
					columns: { userId: true, providerId: true, password: true },
				})
			: [];
		const passkeys = userIds.length
			? await db.query.passkey.findMany({
					where: inArray(passkey.userId, userIds),
					columns: { userId: true },
				})
			: [];
		const orgSsoProviders = await db.query.ssoProvider.findMany({
			where: eq(ssoProvider.organizationId, organizationId),
			columns: { providerId: true },
		});
		const orgSsoProviderIds = new Set(orgSsoProviders.map((p) => p.providerId));
		const apiKeys = await countActiveApiKeysByUser(organizationId);

		return members.map((m) => {
			const userAccounts = accounts.filter((a) => a.userId === m.userId);
			const hasPasswordAccount = userAccounts.some(
				(a) => a.providerId === "credential" && !!a.password,
			);
			const hasPassword = hasPasswordAccount && !passwordSignInDisabled;
			const hasPasskey = passkeys.some((p) => p.userId === m.userId);
			const hasOrgSso = userAccounts.some((a) =>
				orgSsoProviderIds.has(a.providerId),
			);
			const twoFactorEnabled = !!m.user.twoFactorEnabled;
			return {
				userId: m.userId,
				email: m.user.email,
				hasPasswordAccount,
				hasPassword,
				hasPasskey,
				hasOrgSso,
				twoFactorEnabled,
				meetsTwoFactor: twoFactorEnabled || !hasPassword,
				meetsPasskey: hasPasskey || hasOrgSso,
				apiKeysCount: apiKeys.get(m.userId) ?? 0,
			};
		});
	}),
	delete: protectedProcedure
		.use(requireSensitiveVerification)
		.input(
			z.object({
				organizationId: z.string(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			// First, verify the organization exists
			const org = await db.query.organization.findFirst({
				where: eq(organization.id, input.organizationId),
			});

			if (!org) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Organization not found",
				});
			}

			// Verify user is a member of this organization
			const userMember = await db.query.member.findFirst({
				where: and(
					eq(member.organizationId, input.organizationId),
					eq(member.userId, ctx.user.id),
				),
			});

			if (!userMember) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "You are not a member of this organization",
				});
			}

			await assertSignInRequirementForOrganization(ctx, input.organizationId);

			// Only owners can delete the organization
			// Verify the user is either the organization owner or has the owner role
			const isOwner =
				org.ownerId === ctx.user.id || userMember.role === "owner";

			if (!isOwner) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the organization owner can delete it",
				});
			}

			const memberships = await db.query.member.findMany({
				where: eq(member.userId, ctx.user.id),
			});

			if (memberships.length <= 1) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "You can't delete your only organization",
				});
			}

			if ((await findCloudServersByOrg(input.organizationId)).length > 0) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Delete the cloud servers of this organization first",
				});
			}

			const result = await deleteOrganization(input.organizationId);

			await audit(ctx, {
				action: "delete",
				resourceType: "organization",
				resourceId: input.organizationId,
				resourceName: org.name,
			});
			return result;
		}),
	inviteMember: withPermission("member", "create")
		.use(requireSensitiveVerification)
		.input(
			z.object({
				email: z.string().email(),
				role: z.string().min(1),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const orgId = ctx.session.activeOrganizationId;
			const email = input.email.toLowerCase();

			if (IS_CLOUD) {
				await assertMemberLimit(orgId);
			}

			// Check if user is already a member
			const existingUser = await db.query.user.findFirst({
				where: eq(user.email, email),
			});

			if (existingUser) {
				const existingMember = await db.query.member.findFirst({
					where: and(
						eq(member.organizationId, orgId),
						eq(member.userId, existingUser.id),
					),
				});

				if (existingMember) {
					throw new TRPCError({
						code: "CONFLICT",
						message: "User is already a member of this organization",
					});
				}
			}

			// Check for pending invitation
			const existingInvitation = await db.query.invitation.findFirst({
				where: and(
					eq(invitation.organizationId, orgId),
					eq(invitation.email, email),
					eq(invitation.status, "pending"),
				),
			});

			if (existingInvitation) {
				throw new TRPCError({
					code: "CONFLICT",
					message: "An invitation has already been sent to this email",
				});
			}

			// Owner role is non-delegable — no one can invite as owner
			if (input.role === "owner") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Cannot invite a user with the owner role",
				});
			}

			if (
				input.role === "admin" &&
				ctx.user.role !== "owner" &&
				ctx.user.role !== "admin"
			) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only owners and admins can invite a user as admin",
				});
			}

			// If assigning a custom role, verify it exists
			if (!["owner", "admin", "member"].includes(input.role)) {
				const customRole = await db.query.organizationRole.findFirst({
					where: and(
						eq(organizationRole.organizationId, orgId),
						eq(organizationRole.role, input.role),
					),
				});

				if (!customRole) {
					throw new TRPCError({
						code: "NOT_FOUND",
						message: `Role "${input.role}" not found`,
					});
				}
			}

			const [created] = await db
				.insert(invitation)
				.values({
					id: nanoid(),
					organizationId: orgId,
					email,
					role: input.role as any,
					status: "pending",
					expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
					inviterId: ctx.user.id,
				})
				.returning();

			if (IS_CLOUD && created) {
				const host =
					process.env.NODE_ENV === "development"
						? "http://localhost:3000"
						: "https://app.dokploy.com";
				const inviteLink = `${host}/invitation?token=${created.id}`;

				const org = await db.query.organization.findFirst({
					where: eq(organization.id, orgId),
				});

				await sendInvitationEmail({
					email,
					inviteLink,
					organizationName: org?.name || "organization",
				});
			}

			// No resourceId: the invitation id is the sign-up token.
			await audit(ctx, {
				action: "create",
				resourceType: "invitation",
				resourceName: email,
				metadata: { type: "inviteMember", role: input.role },
			});
			return created;
		}),

	allInvitations: withPermission("member", "create").query(async ({ ctx }) => {
		return await db.query.invitation.findMany({
			where: eq(invitation.organizationId, ctx.session.activeOrganizationId),
			orderBy: [desc(invitation.status), desc(invitation.expiresAt)],
		});
	}),
	removeInvitation: withPermission("member", "create")
		.use(requireSensitiveVerification)
		.input(z.object({ invitationId: z.string() }))
		.mutation(async ({ ctx, input }) => {
			const invitationResult = await db.query.invitation.findFirst({
				where: eq(invitation.id, input.invitationId),
			});

			if (!invitationResult) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Invitation not found",
				});
			}

			if (
				invitationResult?.organizationId !== ctx.session.activeOrganizationId
			) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "You are not allowed to remove this invitation",
				});
			}

			const result = await db
				.delete(invitation)
				.where(eq(invitation.id, input.invitationId));
			await audit(ctx, {
				action: "delete",
				resourceType: "invitation",
				resourceName: invitationResult.email,
				metadata: { type: "removeInvitation" },
			});
			return result;
		}),
	updateMemberRole: withPermission("member", "update")
		.use(requireSensitiveVerification)
		.input(
			z.object({
				memberId: z.string(),
				role: z.string().min(1),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			// Fetch the target member
			const target = await db.query.member.findFirst({
				where: eq(member.id, input.memberId),
				with: { user: true },
			});

			if (!target) {
				throw new TRPCError({ code: "NOT_FOUND", message: "Member not found" });
			}

			if (target.organizationId !== ctx.session.activeOrganizationId) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "You are not allowed to update this member's role",
				});
			}

			// Prevent users from changing their own role
			if (target.userId === ctx.user.id) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "You cannot change your own role",
				});
			}

			// Owner role is nontransferable - cannot change to or from owner
			if (target.role === "owner" || input.role === "owner") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "The owner role is nontransferable",
				});
			}

			// Only owners can change admin roles
			// Admins can only change member roles
			if (ctx.user.role === "admin" && target.role === "admin") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message:
						"Only the organization owner can change admin roles. Admins can only modify member roles.",
				});
			}

			const callerIsPrivileged =
				ctx.user.role === "owner" || ctx.user.role === "admin";
			if (
				!callerIsPrivileged &&
				(input.role === "admin" || target.role === "admin")
			) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only owners and admins can assign or change the admin role",
				});
			}

			// If assigning a custom role (not admin/member), verify it exists
			if (input.role !== "admin" && input.role !== "member") {
				const customRole = await db.query.organizationRole.findFirst({
					where: and(
						eq(
							organizationRole.organizationId,
							ctx.session.activeOrganizationId,
						),
						eq(organizationRole.role, input.role),
					),
				});

				if (!customRole) {
					throw new TRPCError({
						code: "NOT_FOUND",
						message: `Custom role "${input.role}" not found`,
					});
				}
			}

			// Update the target member's role
			await db
				.update(member)
				.set({ role: input.role })
				.where(eq(member.id, input.memberId));

			await audit(ctx, {
				action: "update",
				resourceType: "user",
				resourceId: target.userId,
				resourceName: target.user.email,
				metadata: { before: target.role, after: input.role },
			});
			return true;
		}),
	setDefault: protectedProcedure
		.input(
			z.object({
				organizationId: z.string().min(1),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			// Verify user is a member of this organization
			const userMember = await db.query.member.findFirst({
				where: and(
					eq(member.organizationId, input.organizationId),
					eq(member.userId, ctx.user.id),
				),
			});

			if (!userMember) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "You are not a member of this organization",
				});
			}

			// First, unset all defaults for this user
			await db
				.update(member)
				.set({ isDefault: false })
				.where(eq(member.userId, ctx.user.id));

			// Then set this organization as default
			await db
				.update(member)
				.set({ isDefault: true })
				.where(
					and(
						eq(member.organizationId, input.organizationId),
						eq(member.userId, ctx.user.id),
					),
				);

			await audit(ctx, {
				action: "update",
				resourceType: "organization",
				resourceId: input.organizationId,
				metadata: { type: "setDefault" },
			});
			return { success: true };
		}),
	active: protectedProcedure.query(async ({ ctx }) => {
		if (!ctx.session.activeOrganizationId) {
			return null;
		}

		return await db.query.organization.findFirst({
			where: eq(organization.id, ctx.session.activeOrganizationId),
		});
	}),
});
