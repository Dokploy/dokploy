import {
	assertRepositorySourceAllowed,
	assertServiceCredentialAccess,
	cancelKubernetesDeployments,
	clearOldDeployments,
	createKubernetes,
	findEnvironmentById,
	findKubernetesAddress,
	findKubernetesById,
	findKubernetesClusterById,
	findKubernetesPods,
	IS_CLOUD,
	removeKubernetes,
	removeKubernetesDomain,
	saveKubernetesDomain,
	scaleOnKubernetes,
	updateKubernetes,
} from "@dokploy/server";
import { canEditDeployGitSource } from "@dokploy/server/services/git-provider";
import {
	addNewService,
	assertDomainAllowed,
	checkEnvironmentAccess,
	checkPermission,
	checkServiceAccess,
	checkServiceCreationAccess,
	checkServicePermissionAndAccess,
	getDomainRestriction,
	hasPermission,
} from "@dokploy/server/services/permission";
import { TRPCError } from "@trpc/server";
import { nanoid } from "nanoid";
import { z } from "zod";
import { audit } from "@/server/api/utils/audit";
import {
	apiCreateKubernetes,
	apiDeployKubernetes,
	apiFindKubernetesDomain,
	apiFindOneKubernetes,
	apiSaveKubernetesDomain,
	apiSaveKubernetesEnvironment,
	apiUpdateKubernetes,
} from "@/server/db/schema";
import {
	cleanQueuesByKubernetes,
	killDockerBuild,
} from "@/server/queues/queueSetup";
import {
	assertBuildServer,
	queueKubernetesDeployment,
} from "@/server/services/kubernetes";
import { cancelDeployment } from "@/server/utils/deploy";
import {
	createTRPCRouter,
	protectedProcedure,
	requireSensitiveVerification,
} from "../trpc";

export const kubernetesRouter = createTRPCRouter({
	create: protectedProcedure
		.input(apiCreateKubernetes)
		.mutation(async ({ ctx, input }) => {
			const environment = await findEnvironmentById(input.environmentId);
			await checkServiceCreationAccess(ctx, environment);
			await checkPermission(ctx, { kubernetes: ["read"] });
			const cluster = await findKubernetesClusterById(
				input.kubernetesClusterId,
			);
			const { activeOrganizationId } = ctx.session;
			if (
				environment.project.organizationId !== activeOrganizationId ||
				cluster.organizationId !== activeOrganizationId
			) {
				throw new TRPCError({ code: "FORBIDDEN" });
			}
			await assertBuildServer(ctx.session, input.serverId);

			const service = await createKubernetes(input);
			await addNewService(ctx, service.kubernetesId);
			await audit(ctx, {
				action: "create",
				resourceType: "kubernetes",
				resourceId: service.kubernetesId,
				resourceName: service.appName,
			});
			return service;
		}),

	one: protectedProcedure
		.input(apiFindOneKubernetes)
		.query(async ({ ctx, input }) => {
			await checkServiceAccess(ctx, input.kubernetesId, "read");
			const service = await findKubernetesById(input.kubernetesId);
			const provider = {
				github: service.github,
				gitlab: service.gitlab,
				bitbucket: service.bitbucket,
				gitea: service.gitea,
				"azure-devops": service.azureDevops,
				git: null,
				docker: null,
				drop: null,
			}[service.sourceType];
			const hasGitProviderAccess =
				!provider ||
				(await canEditDeployGitSource(provider.gitProviderId, ctx.session));
			const canEdit = await hasPermission(ctx, { service: ["create"] });
			const canDeploy = await hasPermission(ctx, { deployment: ["create"] });
			return {
				...service,
				password: canEdit ? service.password : null,
				refreshToken: canDeploy ? service.refreshToken : null,
				hasGitProviderAccess,
				unauthorizedProvider: hasGitProviderAccess ? null : service.sourceType,
			};
		}),

	update: protectedProcedure
		.input(apiUpdateKubernetes)
		.mutation(async ({ ctx, input }) => {
			const { kubernetesId, ...values } = input;
			await checkServicePermissionAndAccess(ctx, kubernetesId, {
				service: ["create"],
			});
			const service = await findKubernetesById(kubernetesId);
			await assertServiceCredentialAccess(ctx.session, values);
			await assertRepositorySourceAllowed(values, service);
			if (values.serverId !== undefined) {
				await assertBuildServer(ctx.session, values.serverId);
			}
			await updateKubernetes(kubernetesId, values);
			await audit(ctx, {
				action: "update",
				resourceType: "kubernetes",
				resourceId: kubernetesId,
				resourceName: service.appName,
			});
			return true;
		}),

	saveEnvironment: protectedProcedure
		.input(apiSaveKubernetesEnvironment)
		.mutation(async ({ ctx, input }) => {
			const { kubernetesId, ...values } = input;
			await checkServicePermissionAndAccess(ctx, kubernetesId, {
				envVars: ["write"],
			});
			await updateKubernetes(kubernetesId, values);
			const service = await findKubernetesById(kubernetesId);
			await audit(ctx, {
				action: "update",
				resourceType: "kubernetes",
				resourceId: kubernetesId,
				resourceName: service.appName,
			});
			return true;
		}),

	move: protectedProcedure
		.input(apiFindOneKubernetes.extend({ targetEnvironmentId: z.string() }))
		.mutation(async ({ ctx, input }) => {
			await checkEnvironmentAccess(ctx, input.targetEnvironmentId, "read");
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				service: ["create"],
			});
			await updateKubernetes(input.kubernetesId, {
				environmentId: input.targetEnvironmentId,
			});
			const service = await findKubernetesById(input.kubernetesId);
			await audit(ctx, {
				action: "update",
				resourceType: "kubernetes",
				resourceId: service.kubernetesId,
				resourceName: service.appName,
			});
			return service;
		}),

	refreshToken: protectedProcedure
		.input(apiFindOneKubernetes)
		.mutation(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				service: ["create"],
			});
			await updateKubernetes(input.kubernetesId, { refreshToken: nanoid() });
			const service = await findKubernetesById(input.kubernetesId);
			await audit(ctx, {
				action: "update",
				resourceType: "kubernetes",
				resourceId: service.kubernetesId,
				resourceName: service.appName,
			});
			return true;
		}),

	deploy: protectedProcedure
		.input(apiDeployKubernetes)
		.mutation(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				deployment: ["create"],
			});
			const service = await findKubernetesById(input.kubernetesId);
			await queueKubernetesDeployment(service, "deploy", input);
			await audit(ctx, {
				action: "deploy",
				resourceType: "kubernetes",
				resourceId: service.kubernetesId,
				resourceName: service.appName,
			});
			return true;
		}),

	redeploy: protectedProcedure
		.input(apiDeployKubernetes)
		.mutation(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				deployment: ["create"],
			});
			const service = await findKubernetesById(input.kubernetesId);
			await queueKubernetesDeployment(service, "redeploy", input);
			await audit(ctx, {
				action: "rebuild",
				resourceType: "kubernetes",
				resourceId: service.kubernetesId,
				resourceName: service.appName,
			});
			return true;
		}),

	start: protectedProcedure
		.input(apiFindOneKubernetes)
		.mutation(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				deployment: ["create"],
			});
			const service = await findKubernetesById(input.kubernetesId);
			await scaleOnKubernetes(service, service.replicas);
			await updateKubernetes(service.kubernetesId, {
				applicationStatus: "done",
			});
			await audit(ctx, {
				action: "start",
				resourceType: "kubernetes",
				resourceId: service.kubernetesId,
				resourceName: service.appName,
			});
			return true;
		}),

	stop: protectedProcedure
		.input(apiFindOneKubernetes)
		.mutation(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				deployment: ["create"],
			});
			const service = await findKubernetesById(input.kubernetesId);
			await scaleOnKubernetes(service, 0);
			await updateKubernetes(service.kubernetesId, {
				applicationStatus: "idle",
			});
			await audit(ctx, {
				action: "stop",
				resourceType: "kubernetes",
				resourceId: service.kubernetesId,
				resourceName: service.appName,
			});
			return true;
		}),

	delete: protectedProcedure
		.use(requireSensitiveVerification)
		.input(apiFindOneKubernetes)
		.mutation(async ({ ctx, input }) => {
			await checkServiceAccess(ctx, input.kubernetesId, "delete");
			const service = await findKubernetesById(input.kubernetesId);
			if (service.applicationStatus === "running") {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						"The service is being deployed. Wait for it to finish or kill the build before deleting it.",
				});
			}
			cleanQueuesByKubernetes(service.kubernetesId);
			await removeKubernetes(service);
			await audit(ctx, {
				action: "delete",
				resourceType: "kubernetes",
				resourceId: service.kubernetesId,
				resourceName: service.appName,
			});
			return true;
		}),

	pods: protectedProcedure
		.input(apiFindOneKubernetes)
		.query(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				logs: ["read"],
			});
			return findKubernetesPods(await findKubernetesById(input.kubernetesId));
		}),

	address: protectedProcedure
		.input(apiFindOneKubernetes)
		.query(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				domain: ["read"],
			});
			return findKubernetesAddress(
				await findKubernetesById(input.kubernetesId),
			);
		}),

	saveDomain: protectedProcedure
		.input(apiSaveKubernetesDomain)
		.mutation(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				domain: ["create"],
			});
			assertDomainAllowed(await getDomainRestriction(ctx), input);
			await saveKubernetesDomain(
				await findKubernetesById(input.kubernetesId),
				input,
			);
			await audit(ctx, {
				action: input.kubernetesDomainId ? "update" : "create",
				resourceType: "domain",
				resourceId: input.kubernetesId,
				resourceName: input.host,
			});
			return true;
		}),

	removeDomain: protectedProcedure
		.input(apiFindKubernetesDomain)
		.mutation(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				domain: ["delete"],
			});
			const service = await findKubernetesById(input.kubernetesId);
			const domain = service.domains.find(
				({ kubernetesDomainId }) =>
					kubernetesDomainId === input.kubernetesDomainId,
			);
			if (!domain) throw new TRPCError({ code: "NOT_FOUND" });
			await removeKubernetesDomain(service, domain.kubernetesDomainId);
			await audit(ctx, {
				action: "delete",
				resourceType: "domain",
				resourceId: domain.kubernetesDomainId,
				resourceName: domain.host,
			});
			return true;
		}),

	cleanQueues: protectedProcedure
		.input(apiFindOneKubernetes)
		.mutation(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				deployment: ["cancel"],
			});
			cleanQueuesByKubernetes(input.kubernetesId);
		}),

	clearDeployments: protectedProcedure
		.input(apiFindOneKubernetes)
		.mutation(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				deployment: ["create"],
			});
			const service = await findKubernetesById(input.kubernetesId);
			await clearOldDeployments(service.appName, service.serverId);
			await audit(ctx, {
				action: "delete",
				resourceType: "kubernetes",
				resourceId: service.kubernetesId,
				resourceName: service.appName,
			});
			return true;
		}),

	killBuild: protectedProcedure
		.input(apiFindOneKubernetes)
		.mutation(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				deployment: ["cancel"],
			});
			const service = await findKubernetesById(input.kubernetesId);
			await killDockerBuild("application", service.appName, service.serverId);
			await audit(ctx, {
				action: "stop",
				resourceType: "kubernetes",
				resourceId: service.kubernetesId,
				resourceName: service.appName,
			});
		}),

	cancelDeployment: protectedProcedure
		.input(apiFindOneKubernetes)
		.mutation(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.kubernetesId, {
				deployment: ["cancel"],
			});
			if (!IS_CLOUD) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Deployment cancellation only available in cloud version",
				});
			}
			const service = await findKubernetesById(input.kubernetesId);
			await cancelDeployment({
				kubernetesId: service.kubernetesId,
				applicationType: "kubernetes",
			});
			await cancelKubernetesDeployments(service.kubernetesId);
			await audit(ctx, {
				action: "stop",
				resourceType: "kubernetes",
				resourceId: service.kubernetesId,
				resourceName: service.appName,
			});
			return true;
		}),
});
