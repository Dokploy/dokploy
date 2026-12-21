import { timingSafeEqual } from "node:crypto";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import "dotenv/config";
import { dbUrl, findServerById } from "@dokploy/server";
import { zValidator } from "@hono/zod-validator";
import { PgBoss } from "pg-boss";
import { logger } from "./logger.js";
import {
	cancelDeploymentSchema,
	type DeployJob,
	deployJobSchema,
} from "./schema.js";
import { deploy, failStuckDeploy } from "./utils.js";

const app = new Hono();

const QUEUE = "deployments";
const STUCK_QUEUE = "deployments-stuck";

const serviceKey = (job: { applicationId?: string; composeId?: string }) =>
	job.composeId
		? `compose:${job.composeId}`
		: `application:${job.applicationId}`;

const boss = new PgBoss(dbUrl);
boss.on("error", (error) => logger.error("Queue error", error));
await boss.start();
await boss.createQueue(QUEUE, { policy: "singleton" }).catch(() => {});
await boss.createQueue(STUCK_QUEUE).catch(() => {});

// pg-boss fixes group limits when the worker starts, so each server's
// buildsConcurrency travels with its jobs as a tier.
const tiers = Object.fromEntries(
	Array.from({ length: 100 }, (_, i) => [`c${i + 1}`, i + 1]),
);

const deployWorker = await boss.work<DeployJob>(
	QUEUE,
	{
		localConcurrency: Number(process.env.WORKER_CONCURRENCY || 20),
		pollingIntervalSeconds: 1,
		groupConcurrency: { default: 1, tiers },
	},
	async ([job]) => {
		logger.info("Deployment started", job.data);
		await deploy(job.data).catch((error) =>
			logger.error("Deployment failed", { data: job.data, error }),
		);
	},
);

await boss.work<DeployJob, void, { includeMetadata: true }>(
	STUCK_QUEUE,
	{ includeMetadata: true },
	async ([job]) => {
		await failStuckDeploy(job.data, job.createdOn);
	},
);

if (!process.env.API_KEY) {
	console.error(
		"API_KEY is not set; all authenticated routes will be rejected",
	);
}

const isValidApiKey = (header: string | undefined): boolean => {
	const apiKey = process.env.API_KEY;
	if (!apiKey || !header) {
		return false;
	}

	const headerBuffer = Buffer.from(header);
	const apiKeyBuffer = Buffer.from(apiKey);
	if (headerBuffer.length !== apiKeyBuffer.length) {
		return false;
	}

	return timingSafeEqual(headerBuffer, apiKeyBuffer);
};

app.use(async (c, next) => {
	if (c.req.path === "/health") {
		return next();
	}

	const authHeader = c.req.header("X-API-Key");

	if (!isValidApiKey(authHeader)) {
		return c.json({ message: "Invalid API Key" }, 403);
	}

	return next();
});

app.post("/deploy", zValidator("json", deployJobSchema), async (c) => {
	const data = c.req.valid("json");
	const server = await findServerById(data.serverId);
	await boss.send(QUEUE, data, {
		singletonKey: serviceKey(data),
		group: { id: data.serverId, tier: `c${server.buildsConcurrency}` },
		retryLimit: 0,
		deadLetter: STUCK_QUEUE,
		expireInSeconds: 3 * 60 * 60,
		heartbeatSeconds: 60,
	});
	boss.notifyWorker(deployWorker);
	return c.json({ message: "Deployment queued" });
});

app.post(
	"/cancel-deployment",
	zValidator("json", cancelDeploymentSchema),
	async (c) => {
		const data = c.req.valid("json");
		const queued = await boss.findJobs(QUEUE, {
			where: { singletonKey: serviceKey(data), state: "created" },
		});
		if (queued.length > 0) {
			await boss.cancel(
				QUEUE,
				queued.map((job) => job.id),
			);
		}
		return c.json({ message: "Deployment cancellation requested" });
	},
);

app.get("/health", async (c) => {
	return c.json({ status: "ok" });
});

app.get("/jobs", async (c) => {
	const serverId = c.req.query("serverId");
	if (!serverId) {
		return c.json({ message: "serverId is required" }, 400);
	}
	const jobs = await Promise.all(
		(["created", "active"] as const).map((state) =>
			boss.findJobs<DeployJob>(QUEUE, { where: { data: { serverId }, state } }),
		),
	);
	return c.json(
		jobs.flat().map((job) => ({
			id: job.id,
			name: QUEUE,
			data: job.data,
			timestamp: job.createdOn.getTime(),
			processedOn: job.startedOn?.getTime(),
			state: job.state === "active" ? "active" : "waiting",
		})),
	);
});

// On redeploys, finish running builds before exiting. The container's stop
// grace period must be at least as long for this to help.
process.on("SIGTERM", async () => {
	logger.info("Stopping: waiting for running deployments");
	await boss.stop({ graceful: true, timeout: 30 * 60 * 1000 });
	process.exit(0);
});

const port = Number.parseInt(process.env.PORT || "3000");
logger.info("Starting Deployments Server", port);
serve({ fetch: app.fetch, port });
