import type { ApplicationNested } from "@dokploy/server/utils/builders";
import { mechanizePreviewDockerContainer } from "@dokploy/server/utils/builders/preview";
import { expect, it, vi } from "vitest";

const { lock, mutate } = vi.hoisted(() => ({
	lock: vi.fn(),
	mutate: vi.fn(async () => true),
}));

vi.mock("@dokploy/server/services/preview-deployment", () => ({
	withPreviewDeploymentLock: lock,
}));

vi.mock("@dokploy/server/utils/builders", () => ({
	mechanizeDockerContainer: async (
		_application: ApplicationNested,
		withServiceMutation: (
			mutate: () => Promise<boolean>,
		) => Promise<boolean | undefined>,
	) => {
		if (!(await withServiceMutation(mutate))) return false;
	},
}));

const application = {
	appName: "preview-app",
	serverId: "server-1",
} as ApplicationNested;

it("uses the preview lock for the Swarm mutation", async () => {
	mutate.mockClear();
	lock.mockImplementationOnce(async (_id, run) => run());
	await expect(
		mechanizePreviewDockerContainer(application, "pd-1"),
	).resolves.toBe(true);
	expect(lock).toHaveBeenLastCalledWith("pd-1", mutate);
	expect(mutate).toHaveBeenCalledOnce();
});

it("skips the mutation when the preview row is gone", async () => {
	mutate.mockClear();
	lock.mockResolvedValueOnce(undefined);
	await expect(
		mechanizePreviewDockerContainer(application, "pd-1"),
	).resolves.toBe(false);
	expect(mutate).not.toHaveBeenCalled();
});
