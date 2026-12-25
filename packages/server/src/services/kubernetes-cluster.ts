import { db } from "@dokploy/server/db";
import {
	type apiCreateKubernetesCluster,
	type apiUpdateKubernetesCluster,
	kubernetes,
	kubernetesCluster,
} from "@dokploy/server/db/schema";
import {
	getKubernetesClient,
	getKubernetesError,
} from "@dokploy/server/utils/kubernetes";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import type { z } from "zod";

const badRequest = (message: string) =>
	new TRPCError({ code: "BAD_REQUEST", message });

export const createKubernetesCluster = async (
	input: z.infer<typeof apiCreateKubernetesCluster>,
	organizationId: string,
) => {
	const { auth } = await getKubernetesClient(input);
	await auth.createSelfSubjectReview({ body: {} }).catch((error) => {
		throw badRequest(
			`Could not connect to the cluster: ${getKubernetesError(error)}`,
		);
	});
	const [cluster] = await db
		.insert(kubernetesCluster)
		.values({ ...input, organizationId })
		.returning();
	return cluster!;
};

export const findKubernetesClusterById = async (
	kubernetesClusterId: string,
) => {
	const cluster = await db.query.kubernetesCluster.findFirst({
		where: eq(kubernetesCluster.kubernetesClusterId, kubernetesClusterId),
	});
	if (!cluster) {
		throw new TRPCError({ code: "NOT_FOUND", message: "Cluster not found" });
	}
	return cluster;
};

export const findKubernetesClusters = (organizationId: string) =>
	db.query.kubernetesCluster.findMany({
		where: eq(kubernetesCluster.organizationId, organizationId),
		columns: { token: false, caData: false },
	});

export const updateKubernetesCluster = async ({
	kubernetesClusterId,
	...values
}: z.infer<typeof apiUpdateKubernetesCluster>) => {
	await db
		.update(kubernetesCluster)
		.set(values)
		.where(eq(kubernetesCluster.kubernetesClusterId, kubernetesClusterId));
};

export const removeKubernetesCluster = async (kubernetesClusterId: string) => {
	const service = await db.query.kubernetes.findFirst({
		where: eq(kubernetes.kubernetesClusterId, kubernetesClusterId),
	});
	if (service) {
		throw badRequest(`The cluster is used by "${service.name}"`);
	}
	await db
		.delete(kubernetesCluster)
		.where(eq(kubernetesCluster.kubernetesClusterId, kubernetesClusterId));
};
