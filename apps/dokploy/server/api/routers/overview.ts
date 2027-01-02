import {
	getAllBackupSchedulesForOrganization,
	getAllBackupsForOrganization,
	getAllDomainsForOrganization,
	getAllServicesForOrganization,
} from "@dokploy/server";
import { findMemberByUserId } from "@dokploy/server/services/permission";
import { getBackupReadScope } from "@/server/services/overview";
import { createTRPCRouter, protectedProcedure, withPermission } from "../trpc";

export const overviewRouter = createTRPCRouter({
	services: withPermission("service", "read").query(async ({ ctx }) => {
		const orgId = ctx.session.activeOrganizationId;
		const accessedServices =
			ctx.user.role !== "owner" && ctx.user.role !== "admin"
				? (await findMemberByUserId(ctx.user.id, orgId)).accessedServices
				: null;
		return getAllServicesForOrganization(orgId, accessedServices);
	}),

	backups: protectedProcedure.query(async ({ ctx }) => {
		const { accessedServices, permissions } = await getBackupReadScope(ctx);
		return getAllBackupsForOrganization(
			ctx.session.activeOrganizationId,
			accessedServices,
			permissions,
		);
	}),

	backupSchedules: protectedProcedure.query(async ({ ctx }) => {
		const { accessedServices, permissions } = await getBackupReadScope(ctx);
		return getAllBackupSchedulesForOrganization(
			ctx.session.activeOrganizationId,
			accessedServices,
			permissions,
		);
	}),

	domains: withPermission("domain", "read").query(async ({ ctx }) => {
		const orgId = ctx.session.activeOrganizationId;
		const accessedServices =
			ctx.user.role !== "owner" && ctx.user.role !== "admin"
				? (await findMemberByUserId(ctx.user.id, orgId)).accessedServices
				: null;
		return getAllDomainsForOrganization(orgId, accessedServices);
	}),
});
