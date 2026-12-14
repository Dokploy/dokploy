import { createHash } from "node:crypto";
import { db } from "@dokploy/server/db";
import {
	type apiDeployApplicationFromImage,
	deployments,
} from "@dokploy/server/db/schema";
import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import type { z } from "zod";

export type ImageDeployment = {
	deploymentId: string;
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
	await db
		.update(deployments)
		.set({ status, errorMessage, finishedAt: new Date().toISOString() })
		.where(
			and(
				eq(deployments.deploymentId, deploymentId),
				eq(deployments.status, "running"),
			),
		);
}
