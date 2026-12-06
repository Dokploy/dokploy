import {
	getFreshSnapshot,
	observeSwarmApplications,
} from "@dokploy/server/services/application-runtime";
import { summarizeApplicationRuntime } from "@dokploy/server/services/application-runtime-summary";
import { describe, expect, it, vi } from "vitest";

const initial = new Date("2026-12-05T05:18:08Z");
const at = (seconds: number) => new Date(initial.getTime() + seconds * 1000);
const app = {
	applicationId: "app",
	appName: "docs",
	serverId: null,
	replicas: 1,
	modeSwarm: null,
	applicationStatus: "done" as const,
};

describe("application runtime", () => {
	it("shares a snapshot for 30 seconds and refreshes it for a newly added application", () => {
		const now = vi.spyOn(Date, "now").mockReturnValue(at(29).getTime());
		try {
			const snapshot = {
				key: "local",
				serverId: null,
				checkedAt: initial,
				lastSuccessfulAt: initial,
				statuses: {
					app: {
						state: "running" as const,
						runningReplicas: 1,
						desiredReplicas: 1,
						error: null,
					},
				},
			};
			expect(getFreshSnapshot(snapshot, [app])).toBe(snapshot);
			expect(
				getFreshSnapshot(snapshot, [{ applicationId: "new" }]),
			).toBeUndefined();
			const failure = { ...snapshot, statuses: null };
			expect(getFreshSnapshot(failure, [{ applicationId: "new" }])).toBe(
				failure,
			);
			now.mockReturnValue(at(30).getTime());
			expect(getFreshSnapshot(snapshot, [app])).toBeUndefined();
			expect(getFreshSnapshot(failure, [app])).toBeUndefined();
		} finally {
			now.mockRestore();
		}
	});

	it("summarizes known replicas and counts affected and unobserved apps separately", () => {
		const noCounts = {
			runningReplicas: null,
			desiredReplicas: null,
			error: null,
		};
		expect(
			summarizeApplicationRuntime({
				healthy: {
					state: "running",
					runningReplicas: 2,
					desiredReplicas: 2,
					error: null,
				},
				degraded: {
					state: "degraded",
					runningReplicas: 1,
					desiredReplicas: 3,
					error: null,
				},
				down: {
					state: "down",
					runningReplicas: 0,
					desiredReplicas: 1,
					error: null,
				},
				stopped: {
					state: "stopped",
					runningReplicas: 0,
					desiredReplicas: 0,
					error: null,
				},
				otherHost: { ...noCounts, state: "unknown" },
				job: { ...noCounts, state: "job" },
				newApp: { ...noCounts, state: "not-deployed" },
			}),
		).toEqual({ running: 3, desired: 6, known: 4, affected: 2, unknown: 1 });
	});

	it("reads healthy and stopped services in one call without reading task history", async () => {
		const docker = {
			listServices: vi.fn().mockResolvedValue([
				{
					ID: "active",
					Spec: { Name: "docs" },
					ServiceStatus: { RunningTasks: 1, DesiredTasks: 1 },
				},
				{
					ID: "paused",
					Spec: { Name: "docs-preview" },
					ServiceStatus: { RunningTasks: 0, DesiredTasks: 0 },
				},
			]),
			listTasks: vi.fn(),
		};

		const result = await observeSwarmApplications(
			[
				app,
				{ ...app, applicationId: "paused", appName: "docs-preview" },
				{
					...app,
					applicationId: "new",
					appName: "docs-new",
					applicationStatus: "idle",
				},
				{ ...app, applicationId: "removed", appName: "docs-removed" },
			],
			docker,
		);
		expect([...result.values()].map(({ state }) => state)).toEqual([
			"running",
			"stopped",
			"not-deployed",
			"down",
		]);
		expect(docker.listServices).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				status: true,
				filters: JSON.stringify({
					name: ["docs", "docs-preview", "docs-new", "docs-removed"],
				}),
			}),
		);
		expect(docker.listTasks).not.toHaveBeenCalled();
	});

	it("keeps live replica counts when task history is unavailable", async () => {
		const docker = {
			listServices: vi.fn().mockResolvedValue([
				{
					ID: "svc",
					Spec: { Name: "docs" },
					ServiceStatus: { RunningTasks: 1, DesiredTasks: 2 },
				},
			]),
			listTasks: vi.fn().mockRejectedValue(new Error("Docker request failed")),
		};

		const result = await observeSwarmApplications([app], docker);
		expect(result.get("app")).toEqual({
			state: "degraded",
			runningReplicas: 1,
			desiredReplicas: 2,
			error: null,
		});
	});

	it("reports a rejected replacement without overwriting the successful deployment state", async () => {
		const docker = {
			listServices: vi.fn().mockResolvedValue([
				{
					ID: "svc",
					Spec: { Name: "docs", TaskTemplate: { ForceUpdate: 2 } },
					ServiceStatus: { RunningTasks: 0, DesiredTasks: 1 },
				},
			]),
			listTasks: vi.fn().mockResolvedValue([
				{
					ServiceID: "svc",
					Spec: { ForceUpdate: 1 },
					Status: {
						State: "failed",
						Err: "Previous deploy failure",
						Timestamp: at(30).toISOString(),
					},
				},
				{
					ServiceID: "svc",
					Spec: { ForceUpdate: 2 },
					Status: {
						State: "rejected",
						Err: "No such image: docs:latest",
						Timestamp: initial.toISOString(),
					},
				},
			]),
		};
		const result = await observeSwarmApplications([app], docker);
		expect(result.get("app")).toEqual({
			state: "down",
			runningReplicas: 0,
			desiredReplicas: 1,
			error: "No such image: docs:latest",
		});
		expect(app.applicationStatus).toBe("done");
		expect(docker.listServices).toHaveBeenCalledOnce();
		expect(docker.listTasks).toHaveBeenCalledWith(
			expect.objectContaining({
				filters: JSON.stringify({ service: ["svc"] }),
			}),
		);
	});
});
