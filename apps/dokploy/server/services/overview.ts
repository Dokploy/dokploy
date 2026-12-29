import {
	findMemberByUserId,
	hasPermission,
} from "@dokploy/server/services/permission";
import { TRPCError } from "@trpc/server";

// Database and volume backups have separate permissions, so a user may see only one of them.
export const getBackupReadScope = async (ctx: {
	user: { id: string; role: string };
	session: { activeOrganizationId: string };
}) => {
	const [backup, volumeBackup] = await Promise.all([
		hasPermission(ctx, { backup: ["read"] }),
		hasPermission(ctx, { volumeBackup: ["read"] }),
	]);
	if (!backup && !volumeBackup) {
		throw new TRPCError({
			code: "UNAUTHORIZED",
			message: "You don't have access to backups or volume backups",
		});
	}
	const accessedServices =
		ctx.user.role !== "owner" && ctx.user.role !== "admin"
			? (
					await findMemberByUserId(
						ctx.user.id,
						ctx.session.activeOrganizationId,
					)
				).accessedServices
			: null;
	return { accessedServices, permissions: { backup, volumeBackup } };
};
