import { beforeEach, describe, expect, it, vi } from "vitest";
import { processDeploymentJob } from "@/server/queues/deployments-queue";
import { InMemoryQueue } from "@/server/queues/in-memory-queue";

const mocks = vi.hoisted(() => ({
	authorize: vi.fn(),
	find: vi.fn(),
	deploy: vi.fn(),
	insert: vi.fn(),
	lookup: vi.fn(),
	enqueue: vi.fn(),
}));
vi.mock("@dokploy/server/services/permission", () => ({
	checkServicePermissionAndAccess: mocks.authorize,
}));
vi.mock("@dokploy/server/index", () => ({
	IS_CLOUD: false,
	hasValidLicense: vi.fn(async () => false),
	findApplicationById: mocks.find,
	deployApplication: mocks.deploy,
	updateApplicationStatus: vi.fn(),
}));
vi.mock("@dokploy/server/db", () => ({
	db: {
		insert: mocks.insert,
		query: { deployments: { findFirst: mocks.lookup } },
	},
}));
vi.mock("@dokploy/server/lib/auth", () => ({ validateRequest: vi.fn() }));
vi.mock("@/server/api/utils/audit", () => ({ audit: vi.fn() }));
vi.mock("@/server/queues/queueSetup", () => ({
	myQueue: { add: mocks.enqueue },
}));

vi.mock("@dokploy/server/services/image-deployment", async (original) => ({
	...(await original<
		typeof import("@dokploy/server/services/image-deployment")
	>()),
	finishImageDeployment: vi.fn(),
}));
const { applicationRouter } = await import("@/server/api/routers/application");
const caller = applicationRouter.createCaller({
	session: { activeOrganizationId: "org" },
	user: { id: "user", role: "member", email: "ci@example.com" },
} as Parameters<typeof applicationRouter.createCaller>[0]);
const repo = "registry.example.com:5000/team/app";
const digest = "sha256:" + "a".repeat(64);
const input = {
	applicationId: "app",
	dockerImage: repo + ":sha-abc@" + digest,
	requestId: "run-1",
};
const config = {
	applicationId: "app",
	appName: "demo",
	environmentId: "env",
	sourceType: "docker",
	serverId: null,
	dockerImage: repo + ":latest",
};

beforeEach(() => {
	vi.resetAllMocks();
	mocks.find.mockResolvedValue(config);
	const rows = new Map<string, typeof input>();
	mocks.insert.mockReturnValue({
		values: (row: typeof input & { deploymentId: string }) => ({
			onConflictDoNothing: () => ({
				returning: () => {
					if (rows.has(row.deploymentId)) return [];
					rows.set(row.deploymentId, row);
					return [row];
				},
			}),
		}),
	});
	mocks.lookup.mockImplementation(() => Array.from(rows.values())[0]);
});

describe("application.deployFromImage", () => {
	it("checks the requested service before reading the source or reserving a deployment", async () => {
		mocks.authorize.mockRejectedValueOnce(new Error("forbidden"));
		await expect(caller.deployFromImage(input)).rejects.toThrow("forbidden");
		expect(mocks.authorize).toHaveBeenCalledWith(expect.anything(), "app", {
			deployment: ["create", "promote"],
		});
		expect(mocks.find).not.toHaveBeenCalled();
		expect(mocks.insert).not.toHaveBeenCalled();
		expect(mocks.enqueue).not.toHaveBeenCalled();
	});
	it.each([
		repo + ":latest",
		repo + "@sha256:bad",
		repo + "@" + digest + "\n",
		repo + "@" + digest + "@" + digest,
		repo + ";exit@" + digest,
		repo + "/../app@" + digest,
		repo + "-evil@" + digest,
		repo.replace("5000", "5001") + "@" + digest,
		"evil.test/team/app@" + digest,
		"https://" + repo + "@" + digest,
	])("rejects %s", async (dockerImage) => {
		await expect(
			caller.deployFromImage({ ...input, dockerImage }),
		).rejects.toThrow();
		expect(mocks.insert).not.toHaveBeenCalled();
	});
	it("rejects provider changes and non-Docker sources", async () => {
		await expect(
			caller.deployFromImage({
				...input,
				...{ env: "X=1", registryUrl: "other", sourceType: "docker" },
			}),
		).rejects.toThrow();
		mocks.find.mockResolvedValue({ ...config, sourceType: "git" });
		await expect(caller.deployFromImage(input)).rejects.toThrow();
		expect(mocks.enqueue).not.toHaveBeenCalled();
	});
	it("coalesces concurrent retries and refuses reuse with another image", async () => {
		const [first, retry] = await Promise.all([
			caller.deployFromImage(input),
			caller.deployFromImage(input),
		]);
		expect(first).toEqual(retry);
		await expect(
			caller.deployFromImage({ ...input, dockerImage: repo + "@" + digest }),
		).rejects.toMatchObject({ code: "CONFLICT" });
		expect(mocks.enqueue).toHaveBeenCalledTimes(1);
	});
	it("keeps the successful baseline across a failed middle rollout", async () => {
		const queue = new InMemoryQueue({ resolveConcurrency: () => 1 });
		mocks.enqueue.mockImplementation((_name, data) => queue.add(data));
		const a = await caller.deployFromImage(input);
		await caller.deployFromImage({
			...input,
			requestId: "b",
			dockerImage: repo + "@sha256:" + "b".repeat(64),
		});
		const c = await caller.deployFromImage({
			...input,
			requestId: "c",
			dockerImage: repo + "@sha256:" + "c".repeat(64),
		});
		mocks.deploy
			.mockResolvedValueOnce(true)
			.mockRejectedValueOnce(new Error("pull failed"))
			.mockResolvedValueOnce(true);
		queue.process((job) => processDeploymentJob(job, queue));
		await vi.waitFor(() => expect(mocks.deploy).toHaveBeenCalledTimes(3));
		expect(mocks.deploy.mock.calls[2]?.[0].imageDeployment).toMatchObject({
			...c,
			previousImage: a.dockerImage,
		});
	});
	it("hands each worker its own immutable reference and ID through the real FIFO", async () => {
		const queue = new InMemoryQueue({ resolveConcurrency: () => 2 });
		queue.process((job) => processDeploymentJob(job, queue));
		mocks.enqueue.mockImplementation((_name, data) => queue.add(data));
		let release!: () => void;
		mocks.deploy.mockReturnValueOnce(
			new Promise<void>((resolve) => {
				release = resolve;
			}),
		);
		const first = await caller.deployFromImage(input);
		const second = await caller.deployFromImage({
			...input,
			requestId: "run-2",
			dockerImage: repo + "@sha256:" + "b".repeat(64),
		});
		expect(first.deploymentId).not.toBe(second.deploymentId);
		await vi.waitFor(() => expect(mocks.deploy).toHaveBeenCalledTimes(1));
		expect(await queue.getJobs(["waiting"])).toHaveLength(1);
		release();
		await vi.waitFor(() => expect(mocks.deploy).toHaveBeenCalledTimes(2));
		for (const [index, expected] of [first, second].entries()) {
			expect(mocks.deploy.mock.calls[index]?.[0].imageDeployment).toMatchObject(
				expected,
			);
		}
	});
});
