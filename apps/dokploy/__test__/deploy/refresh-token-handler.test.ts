import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	createNodeRequest,
	createNodeResponse,
	type RequestDescriptor,
} from "../utils/node-http";

const mocks = vi.hoisted(() => ({
	applicationsFindFirst: vi.fn(),
	kubernetesFindFirst: vi.fn(),
	queueAdd: vi.fn(),
}));

vi.mock("drizzle-orm", () => ({
	eq: vi.fn((field: string, value: unknown) => ({ field, value })),
}));

vi.mock("@/server/db/schema", () => ({
	applications: {
		refreshToken: "application.refreshToken",
	},
	kubernetes: { refreshToken: "kubernetes.refreshToken" },
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			applications: {
				findFirst: mocks.applicationsFindFirst,
			},
			kubernetes: { findFirst: mocks.kubernetesFindFirst },
		},
	},
}));

vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	shouldDeploy: vi.fn(() => true),
	getBitbucketHeaders: vi.fn(() => ({})),
}));

vi.mock("@/server/queues/queueSetup", () => ({
	myQueue: {
		add: mocks.queueAdd,
	},
}));

vi.mock("@/server/services/webhook-audit", () => ({
	auditWebhookDeploy: vi.fn(),
}));

vi.mock("@/server/utils/deploy", () => ({
	deploy: vi.fn(),
}));

import handler from "@/server/routes/deploy/refresh-token";

const IMAGE = "ghcr.io/dokploy/app";

const createResponse = () => createNodeResponse();

const createRequest = (headers: Record<string, string>, body: unknown) =>
	({
		headers,
		body,
	}) satisfies RequestDescriptor;

// Trimmed from real deliveries for a single `docker/github-builder` push:
// per-platform manifests and the index arrive untagged, tags arrive last
const createRegistryPackageRequest = (tag: string, mediaType: string) =>
	createRequest(
		{ "x-github-event": "registry_package" },
		{
			action: "published",
			registry_package: {
				package_version: {
					version:
						"sha256:ad66dd7acea330b3e20ca2f172cc7ac170ff094a005c7bc9ef27f5f6019a7c58",
					package_url: `${IMAGE}:${tag}`,
					container_metadata: {
						tag: {
							name: tag,
							digest:
								"sha256:ad66dd7acea330b3e20ca2f172cc7ac170ff094a005c7bc9ef27f5f6019a7c58",
						},
						manifest: { media_type: mediaType },
					},
				},
			},
		},
	);

const MANIFEST = "application/vnd.oci.image.manifest.v1+json";
const INDEX = "application/vnd.oci.image.index.v1+json";

describe("Deploy webhook for docker applications", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.queueAdd.mockResolvedValue({ id: "job-id" });
		mocks.applicationsFindFirst.mockResolvedValue({
			applicationId: "application-id",
			sourceType: "docker",
			dockerImage: `${IMAGE}:latest`,
			autoDeploy: true,
			serverId: null,
		});
	});

	it.each([
		["manifest", MANIFEST],
		["index", INDEX],
	])("skips untagged registry_package events (%s)", async (_, mediaType) => {
		const res = createResponse();

		await callHandler(createRegistryPackageRequest("", mediaType), res);

		expect(res.status).toHaveBeenCalledExactlyOnceWith(200);
		expect(res.json).toHaveBeenCalledWith({
			message: "Untagged image version, skipping deployment",
		});
		expect(mocks.queueAdd).not.toHaveBeenCalled();
	});

	it("deploys registry_package events for the configured tag", async () => {
		const res = createResponse();

		await callHandler(createRegistryPackageRequest("latest", INDEX), res);

		expect(res.status).toHaveBeenCalledExactlyOnceWith(200);
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd.mock.calls[0]?.[1]).toMatchObject({
			applicationId: "application-id",
			type: "deploy",
		});
	});

	it.each([
		"sha-8903ce2",
		"sha256-ad66dd7acea330b3e20ca2f172cc7ac170ff094a005c7bc9ef27f5f6019a7c58",
	])("rejects registry_package events for other tags (%s)", async (tag) => {
		const res = createResponse();

		await callHandler(createRegistryPackageRequest(tag, INDEX), res);

		expect(res.status).toHaveBeenCalledExactlyOnceWith(301);
		expect(mocks.queueAdd).not.toHaveBeenCalled();
	});

	it("queues a kubernetes service by its own id", async () => {
		mocks.applicationsFindFirst.mockResolvedValue(undefined);
		mocks.kubernetesFindFirst.mockResolvedValueOnce({
			kubernetesId: "kubernetes-id",
			sourceType: "docker",
			dockerImage: `${IMAGE}:latest`,
			autoDeploy: true,
			serverId: null,
		});
		const res = createResponse();

		await callHandler(createRequest({}, {}), res);

		expect(res.status).toHaveBeenCalledExactlyOnceWith(200);
		const [, job] = mocks.queueAdd.mock.calls[0] ?? [];
		expect(job).toMatchObject({
			kubernetesId: "kubernetes-id",
			applicationType: "kubernetes",
		});
		expect(job).not.toHaveProperty("applicationId");
	});

	it("deploys the configured image when the request has no image info", async () => {
		const res = createResponse();

		await callHandler(createRequest({}, {}), res);

		expect(res.status).toHaveBeenCalledExactlyOnceWith(200);
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
	});

	it.each(["latest", "42"])(
		"deploys Docker Hub webhooks for the configured tag %s",
		async (tag) => {
			mocks.applicationsFindFirst.mockResolvedValue({
				applicationId: "application-id",
				sourceType: "docker",
				dockerImage: `dokploy/app:${tag}`,
				autoDeploy: true,
				serverId: null,
			});
			const res = createResponse();

			await callHandler(
				createRequest(
					{ "user-agent": "Go-http-client/1.1" },
					{
						push_data: { tag },
						repository: { repo_name: "dokploy/app" },
					},
				),
				res,
			);

			expect(res.status).toHaveBeenCalledExactlyOnceWith(200);
			expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
		},
	);
});

function callHandler(
	req: RequestDescriptor,
	res: ReturnType<typeof createNodeResponse>,
) {
	return handler(createNodeRequest(req), res, "refresh-token");
}
