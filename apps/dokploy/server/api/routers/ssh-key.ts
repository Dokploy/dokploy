import {
	createSshKey,
	findSSHKeyById,
	generateSSHKey,
	removeSSHKeyById,
	updateSSHKeyById,
} from "@dokploy/server";
import { db } from "@dokploy/server/db";
import { cloudServer } from "@dokploy/server/db/schema/cloud-server";
import { isEncrypted } from "@dokploy/server/lib/encryption";
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";
import {
	createTRPCRouter,
	protectedProcedure,
	requireSensitiveVerification,
	withPermission,
} from "@/server/api/trpc";
import { audit } from "@/server/api/utils/audit";
import {
	sshKeyListOutput,
	sshKeyOutput,
	sshKeyPublicOutput,
} from "@/server/api/utils/output-schemas";
import {
	apiCreateSshKey,
	apiFindOneSshKey,
	apiGenerateSSHKey,
	apiRemoveSshKey,
	apiUpdateSshKey,
	sshKeys,
} from "@/server/db/schema";

export const sshRouter = createTRPCRouter({
	create: withPermission("sshKeys", "create")
		.use(requireSensitiveVerification)
		.input(apiCreateSshKey)
		.output(sshKeyPublicOutput)
		.mutation(async ({ input, ctx }) => {
			try {
				const { privateKey: _privateKey, ...sshKey } = await createSshKey({
					...input,
					organizationId: ctx.session.activeOrganizationId,
				});
				await audit(ctx, {
					action: "create",
					resourceType: "sshKey",
					resourceName: input.name,
				});
				return sshKey;
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Error creating the SSH key",
					cause: error,
				});
			}
		}),
	remove: withPermission("sshKeys", "delete")
		.use(requireSensitiveVerification)
		.input(apiRemoveSshKey)
		.mutation(async ({ input, ctx }) => {
			try {
				const sshKey = await findSSHKeyById(input.sshKeyId);
				if (sshKey.organizationId !== ctx.session.activeOrganizationId) {
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "SSH key not found",
					});
				}

				const linkedCloudServer = await db.query.cloudServer.findFirst({
					where: eq(cloudServer.sshKeyId, input.sshKeyId),
				});
				if (linkedCloudServer) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message:
							"This SSH key is used by a cloud server and cannot be deleted.",
					});
				}

				await audit(ctx, {
					action: "delete",
					resourceType: "sshKey",
					resourceId: sshKey.sshKeyId,
					resourceName: sshKey.name,
				});
				return await removeSSHKeyById(input.sshKeyId);
			} catch (error) {
				throw error;
			}
		}),
	one: withPermission("sshKeys", "read")
		.input(apiFindOneSshKey)
		.output(sshKeyOutput)
		.query(async ({ input, ctx }) => {
			const sshKey = await findSSHKeyById(input.sshKeyId);

			if (sshKey.organizationId !== ctx.session.activeOrganizationId) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "SSH key not found",
				});
			}
			// encryptedText falls back to the ciphertext when decryption fails
			if (
				(ctx.user.role !== "owner" && ctx.user.role !== "admin") ||
				isEncrypted(sshKey.privateKey)
			) {
				return { ...sshKey, privateKey: "" };
			}
			return sshKey;
		}),
	all: withPermission("sshKeys", "read")
		.output(sshKeyListOutput)
		.query(async ({ ctx }) => {
			return await db.query.sshKeys.findMany({
				columns: { privateKey: false },
				where: eq(sshKeys.organizationId, ctx.session.activeOrganizationId),
				orderBy: desc(sshKeys.createdAt),
			});
		}),
	allForApps: protectedProcedure.query(async ({ ctx }) => {
		return await db.query.sshKeys.findMany({
			columns: {
				sshKeyId: true,
				name: true,
			},
			where: eq(sshKeys.organizationId, ctx.session.activeOrganizationId),
			orderBy: desc(sshKeys.createdAt),
		});
	}),
	generate: withPermission("sshKeys", "read")
		.input(apiGenerateSSHKey)
		.mutation(async ({ input }) => {
			return await generateSSHKey(input.type);
		}),
	update: withPermission("sshKeys", "create")
		.use(requireSensitiveVerification)
		.input(apiUpdateSshKey)
		.output(sshKeyPublicOutput)
		.mutation(async ({ input, ctx }) => {
			try {
				const sshKey = await findSSHKeyById(input.sshKeyId);
				if (sshKey.organizationId !== ctx.session.activeOrganizationId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You are not allowed to update this SSH key",
					});
				}
				const result = await updateSSHKeyById(input);
				if (!result) {
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "SSH key not found",
					});
				}
				await audit(ctx, {
					action: "update",
					resourceType: "sshKey",
					resourceId: sshKey.sshKeyId,
					resourceName: sshKey.name,
				});
				const { privateKey: _privateKey, ...updatedSshKey } = result;
				return updatedSshKey;
			} catch (error) {
				if (error instanceof TRPCError) {
					throw error;
				}
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Error updating this SSH key",
					cause: error,
				});
			}
		}),
});
