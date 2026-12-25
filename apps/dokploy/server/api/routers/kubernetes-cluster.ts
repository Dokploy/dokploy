import {
	createKubernetesCluster,
	findKubernetesClusterById,
	findKubernetesClusters,
	removeKubernetesCluster,
	updateKubernetesCluster,
} from "@dokploy/server";
import { TRPCError } from "@trpc/server";
import { audit } from "@/server/api/utils/audit";
import {
	apiCreateKubernetesCluster,
	apiFindOneKubernetesCluster,
	apiUpdateKubernetesCluster,
} from "@/server/db/schema";
import {
	createTRPCRouter,
	requireSensitiveVerification,
	withPermission,
} from "../trpc";

export const kubernetesClusterRouter = createTRPCRouter({
	create: withPermission("kubernetes", "create")
		.use(requireSensitiveVerification)
		.input(apiCreateKubernetesCluster)
		.mutation(async ({ ctx, input }) => {
			const { token, caData, ...cluster } = await createKubernetesCluster(
				input,
				ctx.session.activeOrganizationId,
			);
			await audit(ctx, {
				action: "create",
				resourceType: "kubernetesCluster",
				resourceId: cluster.kubernetesClusterId,
				resourceName: cluster.name,
			});
			return cluster;
		}),

	all: withPermission("kubernetes", "read").query(({ ctx }) =>
		findKubernetesClusters(ctx.session.activeOrganizationId),
	),

	update: withPermission("kubernetes", "create")
		.input(apiUpdateKubernetesCluster)
		.mutation(async ({ ctx, input }) => {
			const cluster = await findKubernetesClusterById(
				input.kubernetesClusterId,
			);
			if (cluster.organizationId !== ctx.session.activeOrganizationId) {
				throw new TRPCError({ code: "FORBIDDEN" });
			}
			await updateKubernetesCluster(input);
			await audit(ctx, {
				action: "update",
				resourceType: "kubernetesCluster",
				resourceId: cluster.kubernetesClusterId,
				resourceName: cluster.name,
			});
			return true;
		}),

	remove: withPermission("kubernetes", "delete")
		.use(requireSensitiveVerification)
		.input(apiFindOneKubernetesCluster)
		.mutation(async ({ ctx, input }) => {
			const cluster = await findKubernetesClusterById(
				input.kubernetesClusterId,
			);
			if (cluster.organizationId !== ctx.session.activeOrganizationId) {
				throw new TRPCError({ code: "FORBIDDEN" });
			}
			await removeKubernetesCluster(cluster.kubernetesClusterId);
			await audit(ctx, {
				action: "delete",
				resourceType: "kubernetesCluster",
				resourceId: cluster.kubernetesClusterId,
				resourceName: cluster.name,
			});
			return true;
		}),
});
