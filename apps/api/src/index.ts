import { timingSafeEqual } from "node:crypto";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import "dotenv/config";
import { dbUrl } from "@dokploy/server";
import { zValidator } from "@hono/zod-validator";
import { PgBoss } from "pg-boss";
import { logger } from "./logger.js";
import {
	createDeploymentQueue,
	QUEUE,
	STUCK_QUEUE,
	serviceKey,
} from "./queue.js";
import {
	cancelDeploymentSchema,
	type DeployJob,
	deployJobSchema,
} from "./schema.js";
import { deploy, failStuckDeploy } from "./utils.js";

const app = new Hono();

const boss = new PgBoss(dbUrl);
boss.on("error", (error) => logger.error("Queue error", error));
await boss.start();
await boss.createQueue(QUEUE, { policy: "singleton" }).catch(() => {});
await boss.createQueue(STUCK_QUEUE).catch(() => {});

const queue = createDeploymentQueue({
	boss,
	maxActive: Number(process.env.WORKER_CONCURRENCY || 20),
	process: async (job) => {
		logger.info("Deployment started", job);
		await deploy(job);
	},
});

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
	await queue.add(data);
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
	await queue.stop(30 * 60 * 1000);
	await boss.stop({ graceful: true });
	process.exit(0);
});

const port = Number.parseInt(process.env.PORT || "3000");
logger.info("Starting Deployments Server", port);
serve({ fetch: app.fetch, port });
