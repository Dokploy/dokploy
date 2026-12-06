import {
	assertServerAccess,
	createDestination,
	execAsync,
	execAsyncRemote,
	findDestinationById,
	IS_CLOUD,
	removeDestinationById,
	updateDestinationById,
} from "@dokploy/server";
import { db } from "@dokploy/server/db";
import { isEncrypted } from "@dokploy/server/lib/encryption";
import type { Destination } from "@dokploy/server/services/destination";
import { resolvePermissions } from "@dokploy/server/services/permission";
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";
import { quote } from "shell-quote";
import {
	createTRPCRouter,
	protectedProcedure,
	requireSensitiveVerification,
	withPermission,
} from "@/server/api/trpc";
import { audit } from "@/server/api/utils/audit";
import {
	apiCreateDestination,
	apiFindOneDestination,
	apiRemoveDestination,
	apiUpdateDestination,
	destinations,
} from "@/server/db/schema";

const assertEncryptionKeyPresent = (
	encryptionEnabled: boolean | undefined,
	encryptionKey: string | null | undefined,
) => {
	if (encryptionEnabled && !encryptionKey) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "An encryption key is required to encrypt backups",
		});
	}
};

const withReadableKey = (destination: Destination) =>
	destination.encryptionKey && isEncrypted(destination.encryptionKey)
		? { ...destination, encryptionKey: "" }
		: destination;

const BACKUP_ACTIONS_USING_DESTINATIONS = [
	"read",
	"create",
	"update",
	"restore",
] as const;

const canUseBackupDestinations = (
	permissions: Awaited<ReturnType<typeof resolvePermissions>>,
) =>
	BACKUP_ACTIONS_USING_DESTINATIONS.some(
		(action) => permissions.backup[action] || permissions.volumeBackup[action],
	);

export const destinationRouter = createTRPCRouter({
	create: withPermission("destination", "create")
		.use(requireSensitiveVerification)
		.input(apiCreateDestination)
		.mutation(async ({ input, ctx }) => {
			assertEncryptionKeyPresent(input.encryptionEnabled, input.encryptionKey);
			try {
				const result = await createDestination(
					input,
					ctx.session.activeOrganizationId,
				);
				await audit(ctx, {
					action: "create",
					resourceType: "destination",
					resourceId: result.destinationId,
					resourceName: input.name,
				});
				return result;
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Error creating the destination",
					cause: error,
				});
			}
		}),
	testConnection: withPermission("destination", "create")
		.input(apiCreateDestination)
		.mutation(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input.serverId ?? null);
			const {
				secretAccessKey,
				bucket,
				region,
				endpoint,
				accessKey,
				provider,
				additionalFlags,
			} = input;
			try {
				const rcloneFlags = [
					`--s3-access-key-id=${quote([accessKey])}`,
					`--s3-secret-access-key=${quote([secretAccessKey])}`,
					`--s3-region=${quote([region])}`,
					`--s3-endpoint=${quote([endpoint])}`,
					"--s3-no-check-bucket",
					"--s3-force-path-style",
					"--retries 1",
					"--low-level-retries 1",
					"--timeout 10s",
					"--contimeout 5s",
				];
				if (provider) {
					rcloneFlags.unshift(`--s3-provider=${quote([provider])}`);
				}
				if (additionalFlags?.length) {
					rcloneFlags.push(...additionalFlags);
				}
				const rcloneDestination = `:s3:${bucket}`;
				const rcloneCommand = `rclone ls ${rcloneFlags.join(" ")} ${quote([rcloneDestination])}`;

				if (IS_CLOUD && !input.serverId) {
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "Server not found",
					});
				}

				if (IS_CLOUD) {
					await execAsyncRemote(input.serverId || "", rcloneCommand);
				} else {
					await execAsync(rcloneCommand);
				}
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						error instanceof Error
							? error?.message
							: "Error connecting to bucket",
					cause: error,
				});
			}
		}),
	one: withPermission("destination", "read")
		.input(apiFindOneDestination)
		.query(async ({ input, ctx }) => {
			const destination = await findDestinationById(input.destinationId);
			if (destination.organizationId !== ctx.session.activeOrganizationId) {
				throw new TRPCError({
					code: "UNAUTHORIZED",
					message: "You are not allowed to access this destination",
				});
			}
			return withReadableKey(destination);
		}),
	all: protectedProcedure.query(async ({ ctx }) => {
		const permissions = await resolvePermissions(ctx);
		const canManage = permissions.destination.read;
		if (!canManage && !canUseBackupDestinations(permissions)) {
			throw new TRPCError({
				code: "UNAUTHORIZED",
				message: "You don't have access to destinations",
			});
		}
		const result = await db.query.destinations.findMany({
			where: eq(destinations.organizationId, ctx.session.activeOrganizationId),
			orderBy: [desc(destinations.createdAt)],
		});
		return result.map((destination) => {
			if (canManage) return withReadableKey(destination);
			// Keep backup-only callers independent of new destination fields.
			return {
				destinationId: destination.destinationId,
				name: destination.name,
				createdAt: destination.createdAt,
				encryptionEnabled: destination.encryptionEnabled,
				encryptionKey: "",
			};
		});
	}),
	remove: withPermission("destination", "delete")
		.use(requireSensitiveVerification)
		.input(apiRemoveDestination)
		.mutation(async ({ input, ctx }) => {
			try {
				const destination = await findDestinationById(input.destinationId);

				if (destination.organizationId !== ctx.session.activeOrganizationId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You are not allowed to delete this destination",
					});
				}
				const result = await removeDestinationById(
					input.destinationId,
					ctx.session.activeOrganizationId,
				);
				await audit(ctx, {
					action: "delete",
					resourceType: "destination",
					resourceId: input.destinationId,
					resourceName: destination.name,
				});
				return result;
			} catch (error) {
				throw error;
			}
		}),
	update: withPermission("destination", "create")
		.use(requireSensitiveVerification)
		.input(apiUpdateDestination)
		.mutation(async ({ input, ctx }) => {
			try {
				const destination = await findDestinationById(input.destinationId);
				if (destination.organizationId !== ctx.session.activeOrganizationId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You are not allowed to update this destination",
					});
				}
				if (
					destination.encryptionKey &&
					input.encryptionKey !== undefined &&
					input.encryptionKey !== destination.encryptionKey
				) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "The encryption key cannot be changed",
					});
				}
				assertEncryptionKeyPresent(
					input.encryptionEnabled,
					input.encryptionKey ?? destination.encryptionKey,
				);
				const result = await updateDestinationById(input.destinationId, {
					...input,
					encryptionKey: destination.encryptionKey
						? undefined
						: input.encryptionKey,
					organizationId: ctx.session.activeOrganizationId,
				});
				await audit(ctx, {
					action: "update",
					resourceType: "destination",
					resourceId: input.destinationId,
					resourceName: input.name,
				});
				return result;
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						error instanceof Error
							? error?.message
							: "Error connecting to bucket",
					cause: error,
				});
			}
		}),
});
