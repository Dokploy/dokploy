import {
	assertServerAccess,
	createDestination,
	execAsync,
	execAsyncRemote,
	findDestinationById,
	findDestinationOptionsByOrganization,
	IS_CLOUD,
	removeDestinationById,
	updateDestinationById,
} from "@dokploy/server";
import { db } from "@dokploy/server/db";
import { isEncrypted } from "@dokploy/server/lib/encryption";
import type { Destination } from "@dokploy/server/services/destination";
import { resolvePermissions } from "@dokploy/server/services/permission";
import {
	getS3Credentials,
	getS3CredentialsOptions,
} from "@dokploy/server/utils/backups/utils";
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

const assertEnvAuthAllowed = (
	accessKey: string,
	secretAccessKey: string,
	role: string,
) => {
	if (accessKey.trim() || secretAccessKey.trim()) {
		return;
	}
	if (IS_CLOUD) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				"Access Key ID and Secret Access Key are required on Dokploy Cloud",
		});
	}
	if (role !== "owner") {
		throw new TRPCError({
			code: "FORBIDDEN",
			message:
				"Only the organization owner can use IAM role / environment authentication",
		});
	}
};

const normalizeCredentials = <
	T extends { accessKey?: string; secretAccessKey?: string },
>(
	input: T,
): T => ({
	...input,
	...(input.accessKey !== undefined
		? { accessKey: input.accessKey.trim() ? input.accessKey : "" }
		: {}),
	...(input.secretAccessKey !== undefined
		? {
				secretAccessKey: input.secretAccessKey.trim()
					? input.secretAccessKey
					: "",
			}
		: {}),
});

export const destinationRouter = createTRPCRouter({
	create: withPermission("destination", "create")
		.use(requireSensitiveVerification)
		.input(apiCreateDestination)
		.mutation(async ({ input, ctx }) => {
			assertEncryptionKeyPresent(input.encryptionEnabled, input.encryptionKey);
			assertEnvAuthAllowed(
				input.accessKey,
				input.secretAccessKey,
				ctx.user.role,
			);
			try {
				const result = await createDestination(
					normalizeCredentials(input),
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
			const serverId = input.serverId?.trim() || null;
			await assertServerAccess(ctx.session, serverId);
			assertEnvAuthAllowed(
				input.accessKey,
				input.secretAccessKey,
				ctx.user.role,
			);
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
					...getS3Credentials(
						{
							accessKey,
							secretAccessKey,
							region,
							endpoint,
							provider,
							additionalFlags,
							organizationId: ctx.session.activeOrganizationId,
						},
						await getS3CredentialsOptions(serverId),
					),
					"--retries 1",
					"--low-level-retries 1",
					"--timeout 10s",
					"--contimeout 5s",
				];
				const rcloneDestination = `:s3:${bucket}`;
				const rcloneCommand = `rclone ls ${rcloneFlags.join(" ")} ${quote([rcloneDestination])}`;

				if (IS_CLOUD && !serverId) {
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "Server not found",
					});
				}

				if (serverId) {
					await execAsyncRemote(serverId, rcloneCommand);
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
	backupOptions: withPermission("backup", "read").query(({ ctx }) =>
		findDestinationOptionsByOrganization(ctx.session.activeOrganizationId),
	),
	volumeBackupOptions: withPermission("volumeBackup", "read").query(({ ctx }) =>
		findDestinationOptionsByOrganization(ctx.session.activeOrganizationId),
	),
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
				const nextAccessKey =
					input.accessKey !== undefined
						? input.accessKey.trim()
							? input.accessKey
							: ""
						: destination.accessKey;
				const nextSecretAccessKey =
					input.secretAccessKey !== undefined
						? input.secretAccessKey.trim()
							? input.secretAccessKey
							: ""
						: destination.secretAccessKey;
				assertEnvAuthAllowed(nextAccessKey, nextSecretAccessKey, ctx.user.role);
				const result = await updateDestinationById(input.destinationId, {
					...normalizeCredentials(input),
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
				if (error instanceof TRPCError) {
					throw error;
				}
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
