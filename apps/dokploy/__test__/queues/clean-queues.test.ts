import { describe, expect, it, vi } from "vitest";

const updateDeploymentStatus = vi.fn();

vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	updateDeploymentStatus: (...args: unknown[]) =>
		updateDeploymentStatus(...args),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
}));

vi.mock("../../server/queues/concurrency", () => ({
	resolveBuildsConcurrency: () => 1,
}));

vi.mock("../../server/queues/deployments-queue", () => ({
	processDeploymentJob: () => new Promise(() => {}),
}));

import {
	cleanQueuesByApplication,
	myQueue,
} from "../../server/queues/queueSetup";

const job = (deploymentId?: string) => ({
	applicationId: "app-1",
	titleLog: "Manual deployment",
	descriptionLog: "",
	type: "deploy" as const,
	applicationType: "application" as const,
	deploymentId,
});

describe("cleanQueuesByApplication", () => {
	it("cancels the pre-created deployment of every removed waiting job", async () => {
		await myQueue.add("deployments", job("active-id"));
		await myQueue.add("deployments", job("waiting-id"));
		await myQueue.add("deployments", job());
		await new Promise((resolve) => setTimeout(resolve, 0));

		await cleanQueuesByApplication("app-1");

		expect(updateDeploymentStatus).toHaveBeenCalledTimes(1);
		expect(updateDeploymentStatus).toHaveBeenCalledWith(
			"waiting-id",
			"cancelled",
		);
		const remaining = await myQueue.getJobs();
		expect(
			remaining.map((j) => (j.data as { deploymentId?: string }).deploymentId),
		).toEqual(["active-id"]);
	});
});
