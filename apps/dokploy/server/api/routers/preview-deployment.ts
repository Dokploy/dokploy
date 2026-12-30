import {
	findApplicationById,
	findPreviewDeploymentById,
	findPreviewDeploymentsByApplicationId,
	getDomainHost,
	removePreviewDeployment,
	sanitizeDomainForOutput,
	upsertPreviewDeployment,
} from "@dokploy/server";
import {
	checkServicePermissionAndAccess,
	getDomainRestriction,
	previewViolation,
} from "@dokploy/server/services/permission";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { audit } from "@/server/api/utils/audit";
import {
	apiCreatePreviewDeployment,
	apiFindAllByApplication,
} from "@/server/db/schema";
import { queuePreviewDeployment } from "@/server/services/preview-deployment";
import { createTRPCRouter, protectedProcedure } from "../trpc";

export const previewDeploymentRouter = createTRPCRouter({
	create: protectedProcedure
		.input(apiCreatePreviewDeployment)
		.mutation(async ({ input, ctx }) => {
			await checkServicePermissionAndAccess(ctx, input.applicationId, {
				deployment: ["create"],
			});
			const restriction = await getDomainRestriction(ctx);
			if (restriction) {
				const application = await findApplicationById(input.applicationId);
				const message = previewViolation(restriction, {
					active: true,
					wildcard: application.previewWildcard,
					https: application.previewHttps,
					path: application.previewPath,
				});
				if (message) throw new TRPCError({ code: "FORBIDDEN", message });
			}

			const preview = await upsertPreviewDeployment(input);
			await queuePreviewDeployment(preview.previewDeploymentId, {
				type: "deploy",
				titleLog: "Preview Deployment",
			});
			await audit(ctx, {
				action: "create",
				resourceType: "previewDeployment",
				resourceId: preview.previewDeploymentId,
			});
			return {
				previewDeploymentId: preview.previewDeploymentId,
				url: preview.domain && getDomainHost(preview.domain),
			};
		}),

	all: protectedProcedure
		.input(apiFindAllByApplication)
		.query(async ({ input, ctx }) => {
			await checkServicePermissionAndAccess(ctx, input.applicationId, {
				deployment: ["read"],
			});
			const previews = await findPreviewDeploymentsByApplicationId(
				input.applicationId,
			);
			return previews.map((preview) => ({
				...preview,
				domain: preview.domain && sanitizeDomainForOutput(preview.domain),
			}));
		}),

	one: protectedProcedure
		.input(z.object({ previewDeploymentId: z.string() }))
		.query(async ({ input, ctx }) => {
			const previewDeployment = await findPreviewDeploymentById(
				input.previewDeploymentId,
			);
			await checkServicePermissionAndAccess(
				ctx,
				previewDeployment.applicationId,
				{ deployment: ["read"] },
			);
			return {
				...previewDeployment,
				domain:
					previewDeployment.domain &&
					sanitizeDomainForOutput(previewDeployment.domain),
			};
		}),

	delete: protectedProcedure
		.input(z.object({ previewDeploymentId: z.string() }))
		.mutation(async ({ input, ctx }) => {
			const previewDeployment = await findPreviewDeploymentById(
				input.previewDeploymentId,
			);
			await checkServicePermissionAndAccess(
				ctx,
				previewDeployment.applicationId,
				{ deployment: ["cancel"] },
			);
			await removePreviewDeployment(input.previewDeploymentId);
			await audit(ctx, {
				action: "delete",
				resourceType: "previewDeployment",
				resourceId: input.previewDeploymentId,
			});
			return true;
		}),

	deploy: protectedProcedure
		.input(z.object({ previewDeploymentId: z.string() }))
		.mutation(async ({ input, ctx }) => {
			const previewDeployment = await findPreviewDeploymentById(
				input.previewDeploymentId,
			);
			await checkServicePermissionAndAccess(
				ctx,
				previewDeployment.applicationId,
				{ deployment: ["create"] },
			);
			await queuePreviewDeployment(input.previewDeploymentId, {
				type: "deploy",
				titleLog: "Preview Deployment",
			});
			await audit(ctx, {
				action: "deploy",
				resourceType: "previewDeployment",
				resourceId: input.previewDeploymentId,
			});
			return true;
		}),

	redeploy: protectedProcedure
		.input(
			z.object({
				previewDeploymentId: z.string(),
				title: z.string().optional(),
				description: z.string().optional(),
			}),
		)
		.mutation(async ({ input, ctx }) => {
			const previewDeployment = await findPreviewDeploymentById(
				input.previewDeploymentId,
			);
			await checkServicePermissionAndAccess(
				ctx,
				previewDeployment.applicationId,
				{ deployment: ["create"] },
			);
			await queuePreviewDeployment(input.previewDeploymentId, {
				type: "redeploy",
				titleLog: input.title || "Rebuild Preview Deployment",
				descriptionLog: input.description || "",
			});
			await audit(ctx, {
				action: "redeploy",
				resourceType: "previewDeployment",
				resourceId: input.previewDeploymentId,
			});
			return true;
		}),
});
