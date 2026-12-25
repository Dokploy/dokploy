import {
	getAccessibleServerIds,
	getWebServerSettings,
	IS_CLOUD,
} from "@dokploy/server";
import { TRPCError } from "@trpc/server";
import type { DeploymentJob } from "@/server/queues/queue-types";
import { myQueue } from "@/server/queues/queueSetup";
import { deploy } from "@/server/utils/deploy";

export const assertBuildServer = async (
	session: Parameters<typeof getAccessibleServerIds>[0],
	serverId?: string | null,
) => {
	if (!serverId) {
		if (IS_CLOUD || (await getWebServerSettings())?.remoteServersOnly) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: "Select a server to build on",
			});
		}
		return;
	}
	if (!(await getAccessibleServerIds(session)).has(serverId)) {
		throw new TRPCError({
			code: "UNAUTHORIZED",
			message: "You are not authorized to access this server",
		});
	}
};

export const queueKubernetesDeployment = async (
	service: { kubernetesId: string; serverId: string | null },
	type: "deploy" | "redeploy",
	input: { title?: string; description?: string },
) => {
	const job: DeploymentJob = {
		kubernetesId: service.kubernetesId,
		titleLog:
			input.title ||
			(type === "deploy" ? "Manual deployment" : "Rebuild deployment"),
		descriptionLog: input.description || "",
		type,
		applicationType: "kubernetes",
		server: !!service.serverId,
		serverId: service.serverId ?? undefined,
	};
	if (!IS_CLOUD) {
		await myQueue.add("deployments", job);
		return;
	}
	if (!service.serverId) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Select a server to build on",
		});
	}
	deploy(job).catch((error) => {
		console.error("Background deployment failed:", error);
	});
};
