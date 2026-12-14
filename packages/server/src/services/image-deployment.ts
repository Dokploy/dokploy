import { createHash } from "node:crypto";
import { db } from "@dokploy/server/db";
import {
	type apiDeployApplicationFromImage,
	applications,
	deployments,
	environments,
	projects,
} from "@dokploy/server/db/schema";
import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import type { z } from "zod";
import { trackDeploymentResult } from "../utils/tracking/posthog";
import { checkServicePermissionAndAccess } from "./permission";

export type ImageDeployment = {
	deploymentId: string;
	userId: string;
	acceptedAt: string;
	previousImage: string | null;
	dockerImage: string;
	organizationId: string;
	environmentId: string;
	serverId: string | null;
};

// Reserve before enqueueing. The primary key arbitrates simultaneous retries.
// Like other deployments these are cancelled on restart and expire with history.
export async function reserveImageDeployment(
	input: z.infer<typeof apiDeployApplicationFromImage>,
) {
	const { applicationId, requestId, dockerImage } = input;
	const deploymentId = requestId
		? createHash("sha256")
				.update(JSON.stringify([applicationId, requestId]))
				.digest("hex")
		: nanoid();
	const title = input.title || "Deploy from image";
	const description = [`Image: ${dockerImage}`, input.description]
		.filter(Boolean)
		.join("\n");
	const [inserted] = await db
		.insert(deployments)
		.values({
			deploymentId,
			applicationId,
			title,
			description,
			logPath: "",
			status: "running",
		})
		.onConflictDoNothing({ target: deployments.deploymentId })
		.returning({ deploymentId: deployments.deploymentId });
	if (!inserted) {
		const existing = await db.query.deployments.findFirst({
			where: and(
				eq(deployments.deploymentId, deploymentId),
				eq(deployments.applicationId, applicationId),
			),
			columns: { title: true, description: true },
		});
		if (
			!existing ||
			existing.title !== title ||
			existing.description !== description
		) {
			throw new TRPCError({
				code: "CONFLICT",
				message: "This requestId is already bound to a different deployment",
			});
		}
	}
	return { deploymentId, title, description, created: !!inserted };
}

export async function finishImageDeployment(
	deploymentId: string,
	status: "error" | "cancelled",
	errorMessage: string,
) {
	const changed = await db
		.update(deployments)
		.set({ status, errorMessage, finishedAt: new Date().toISOString() })
		.where(
			and(
				eq(deployments.deploymentId, deploymentId),
				eq(deployments.status, "running"),
			),
		)
		.returning({ id: deployments.deploymentId });
	return changed.length > 0;
}

async function authorizePromotion(applicationId: string, job: ImageDeployment) {
	await checkServicePermissionAndAccess(
		{
			user: { id: job.userId },
			session: { activeOrganizationId: job.organizationId },
		},
		applicationId,
		{ deployment: ["create", "promote"] },
	);
}

// Capture the version returned when the worker marks this application running.
// PostgreSQL changes xmin on every update, including an edit followed by a revert.
export async function beginPromotion(
	applicationId: string,
	job: ImageDeployment,
	configuredImage: string | null,
) {
	await authorizePromotion(applicationId, job);
	const [row] = await db
		.select({
			version: sql<string>`xmin::text`,
			image: applications.dockerImage,
			source: applications.sourceType,
		})
		.from(applications)
		.where(eq(applications.applicationId, applicationId));
	if (!row || row.source !== "docker" || row.image !== configuredImage)
		throw new Error("Docker source changed before rollout");
	if (row.image !== job.previousImage) {
		// A preceding FIFO release commits the source and its deployment in
		// the same transaction. A manual edit cannot produce that pair.
		const previous = await db.query.deployments.findFirst({
			where: and(
				eq(deployments.applicationId, applicationId),
				eq(deployments.status, "done"),
				eq(deployments.isPreviewDeployment, false),
				sql`${deployments.finishedAt} >= ${job.acceptedAt}`,
				sql`xmin::text = ${row.version}`,
			),
			columns: { deploymentId: true },
		});
		if (!previous) throw new Error("Saved image changed while queued");
	}
	const [active] = await db
		.update(applications)
		.set({ applicationStatus: "running" })
		.where(
			and(
				eq(applications.applicationId, applicationId),
				sql`xmin::text = ${row.version}`,
			),
		)
		.returning({ version: sql<string>`xmin::text` });
	if (!active) throw new Error("Application changed before rollout");
	return active.version;
}

export async function promoteImage(
	applicationId: string,
	job: ImageDeployment,
	version: string,
	description: string,
) {
	await authorizePromotion(applicationId, job);
	await db.transaction(async (tx) => {
		const [saved] = await tx
			.update(applications)
			.set({ dockerImage: job.dockerImage, applicationStatus: "done" })
			.where(
				and(
					eq(applications.applicationId, applicationId),
					eq(applications.sourceType, "docker"),
					eq(applications.environmentId, job.environmentId),
					sql`xmin::text = ${version}`,
					sql`exists (${tx
						.select({ id: environments.environmentId })
						.from(environments)
						.innerJoin(projects, eq(projects.projectId, environments.projectId))
						.where(
							and(
								eq(environments.environmentId, job.environmentId),
								eq(projects.organizationId, job.organizationId),
							),
						)})`,
				),
			)
			.returning({ id: applications.applicationId });
		if (!saved) throw new Error("Application changed during rollout");
		const [done] = await tx
			.update(deployments)
			.set({ status: "done", finishedAt: new Date().toISOString() })
			.where(
				and(
					eq(deployments.deploymentId, job.deploymentId),
					eq(deployments.applicationId, applicationId),
					eq(deployments.status, "running"),
					eq(deployments.isPreviewDeployment, false),
					eq(deployments.description, description),
					sql`${deployments.startedAt} is not null`,
				),
			)
			.returning({ id: deployments.deploymentId });
		if (!done) throw new Error("Image deployment is no longer active");
	});
	void trackDeploymentResult(job.deploymentId, "done").catch((error) =>
		console.error("Failed to track deployment result", error),
	);
}
