import {
	findBuildsConcurrencyLimits,
	withDeploymentQueueLock,
} from "@dokploy/server";
import { sql } from "drizzle-orm";
import { fromDrizzle, type Job, type PgBoss } from "pg-boss";
import { logger } from "./logger.js";
import type { DeployJob } from "./schema.js";

export const QUEUE = "deployments";
export const STUCK_QUEUE = "deployments-stuck";

const POLL_MS = 1000;
const HEARTBEAT_SECONDS = 60;

export const serviceKey = (job: {
	applicationId?: string;
	composeId?: string;
}) =>
	job.composeId
		? `compose:${job.composeId}`
		: `application:${job.applicationId}`;

interface DeploymentQueueOptions {
	boss: PgBoss;
	process: (job: DeployJob) => Promise<unknown>;
	/** Max deployments this instance runs at once, across all servers. */
	maxActive: number;
}

/**
 * Starts deployments in the same order as the self-hosted in-memory queue: per
 * server, the oldest job whose service is not already deploying.
 *
 * Not built on `boss.work()`: its parallel fetches skip each other's locked
 * rows and give back jobs over the group limit, so jobs can start out of order.
 */
export const createDeploymentQueue = ({
	boss,
	process,
	maxActive,
}: DeploymentQueueOptions) => {
	const active = new Map<string, Promise<void>>();
	let draining: Promise<void> | null = null;
	let wakeRequested = false;
	let stopped = false;

	const claimNext = async () => {
		// Read on every fetch so a new limit also applies to queued jobs.
		const tiers = await findBuildsConcurrencyLimits();
		// The lock keeps the order across instances, which overlap during a redeploy.
		const [job] = await withDeploymentQueueLock((tx) =>
			boss.fetch<DeployJob>(QUEUE, {
				batchSize: 1,
				groupConcurrency: { default: 1, tiers },
				db: fromDrizzle(tx, sql),
			}),
		);
		return job;
	};

	const run = async (job: Job<DeployJob>) => {
		try {
			await process(job.data);
		} catch (error) {
			logger.error("Deployment failed", { data: job.data, error });
		}
		try {
			await boss.complete(QUEUE, job.id);
		} catch (error) {
			logger.error("Could not complete the job", { id: job.id, error });
		} finally {
			active.delete(job.id);
			wake();
		}
	};

	const drain = async () => {
		do {
			wakeRequested = false;
			while (!stopped && active.size < maxActive) {
				const job = await claimNext();
				if (!job) break;
				active.set(job.id, run(job));
			}
		} while (wakeRequested && !stopped);
	};

	const wake = () => {
		if (stopped) return;
		wakeRequested = true;
		draining ??= drain()
			.catch((error) => logger.error("Queue fetch failed", error))
			.finally(() => {
				draining = null;
			});
	};

	const heartbeat = setInterval(
		() => {
			if (active.size === 0) return;
			boss
				.touch(QUEUE, [...active.keys()])
				.catch((error) => logger.error("Queue heartbeat failed", error));
		},
		(HEARTBEAT_SECONDS * 1000) / 3,
	);
	// Picks up jobs and free slots from other instances, and limit changes.
	const poll = setInterval(wake, POLL_MS);
	wake();

	return {
		async add(data: DeployJob) {
			await boss.send(QUEUE, data, {
				singletonKey: serviceKey(data),
				group: { id: data.serverId, tier: data.serverId },
				retryLimit: 0,
				deadLetter: STUCK_QUEUE,
				expireInSeconds: 3 * 60 * 60,
				heartbeatSeconds: HEARTBEAT_SECONDS,
			});
			wake();
		},
		/** Stops taking jobs and waits for the running ones. */
		async stop(timeoutMs: number) {
			stopped = true;
			clearInterval(poll);
			await draining;
			let timer: NodeJS.Timeout | undefined;
			await Promise.race([
				Promise.all(active.values()),
				new Promise((resolve) => {
					timer = setTimeout(resolve, timeoutMs);
				}),
			]);
			clearTimeout(timer);
			clearInterval(heartbeat);
		},
	};
};
