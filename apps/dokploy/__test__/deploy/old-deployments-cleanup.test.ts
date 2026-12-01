import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	statuses: [] as unknown[],
	failRemote: (_command: string): boolean => true,
}));

vi.mock("@dokploy/server/db", () => {
	const app = {
		applicationId: "app-1",
		appName: "app",
		serverId: "srv-1",
		buildServerId: null,
	};
	const server = { serverId: "srv-1", organizationId: "org-1" };
	const oldDeployments = Array.from({ length: 11 }, (_, i) => ({
		deploymentId: `old-${i}`,
		logPath: `/etc/dokploy/logs/app/old-${i}.log`,
		rollbackId: null,
	}));
	const chain: Record<string, unknown> = {};
	Object.assign(chain, {
		set: (values: { applicationStatus?: string }) => {
			if (values.applicationStatus)
				state.statuses.push(values.applicationStatus);
			return chain;
		},
		where: () => chain,
		values: () => chain,
		returning: async () => [{ deploymentId: "new", logPath: "/new.log" }],
	});
	return {
		db: {
			query: new Proxy(
				{},
				{
					get: (_, table) => ({
						findFirst: async () => (table === "server" ? server : app),
						findMany: async () =>
							table === "deployments" ? oldDeployments : [],
					}),
				},
			),
			update: () => chain,
			insert: () => chain,
			delete: () => chain,
		},
	};
});

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	execAsync: vi.fn(async () => ({ stdout: "", stderr: "" })),
	execAsyncRemote: vi.fn(async (_serverId: string, command: string) => {
		if (state.failRemote(command)) {
			throw new Error("connect ECONNREFUSED");
		}
		return { stdout: "", stderr: "" };
	}),
}));

import { createDeployment } from "@dokploy/server/services/deployment";

const deploy = () =>
	createDeployment({
		applicationId: "app-1",
		title: "Deploy",
		description: "",
	});

describe("createDeployment with more than 10 old deployments on a remote server", () => {
	beforeEach(() => {
		state.statuses = [];
	});

	it("marks the application as error when the server can't be reached", async () => {
		state.failRemote = () => true;
		await expect(deploy()).rejects.toThrow("Error creating the deployment");
		expect(state.statuses).toEqual(["error"]);
	});

	it("still deploys when only removing the old logs fails", async () => {
		state.failRemote = (command) => command.includes("rm -rf");
		await expect(deploy()).resolves.toMatchObject({ deploymentId: "new" });
		expect(state.statuses).toEqual([]);
	});
});
