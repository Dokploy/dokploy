import { expect, it, vi } from "vitest";
import { parse } from "yaml";

vi.mock("@dokploy/server/services/permission", () => ({
	checkServicePermissionAndAccess: vi.fn(async () => undefined),
}));

vi.mock("@dokploy/server", async () => {
	const { addDomainToCompose } = await import(
		"@dokploy/server/utils/docker/domain"
	);
	return {
		addDomainToCompose,
		findComposeById: vi.fn(async () => ({
			composeId: "compose-1",
			appName: "example-compose",
			sourceType: "raw",
			serverId: "server-1",
			composeFile: "services:\n  web:\n    image: nginx\n",
		})),
		findDomainsByComposeId: vi.fn(async () => []),
		withComposePreview: vi.fn(async () => {
			throw new Error("SSH connection unavailable");
		}),
	};
});

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

vi.mock("@/server/queues/queueSetup", () => ({
	cleanQueuesByCompose: vi.fn(),
	killDockerBuild: vi.fn(),
	myQueue: { add: vi.fn() },
}));

const { composeRouter } = await import("@/server/api/routers/compose");

it("renders a raw compose preview when the deployment server is offline", async () => {
	const caller = composeRouter.createCaller({
		session: { activeOrganizationId: "org-1" },
		user: { id: "user-1", email: "user@example.com", role: "owner" },
	} as Parameters<typeof composeRouter.createCaller>[0]);

	const preview = await caller.getConvertedCompose({ composeId: "compose-1" });

	expect(parse(preview).services.web.image).toBe("nginx");
});
