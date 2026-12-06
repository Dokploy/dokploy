import {
	getOutageTransition,
	getReplicaState,
	RUNTIME_POLL_INTERVAL_MS,
	RUNTIME_STALE_MS,
} from "@dokploy/server/services/application-runtime-state";
import { describe, expect, it, vi } from "vitest";

const emptyOutage = { downSince: null, downNotified: false };
const initial = new Date("2026-12-05T05:18:08Z");
const at = (seconds: number) => new Date(initial.getTime() + seconds * 1000);

describe("application runtime", () => {
	it("represents running, degraded, down and deliberately stopped replicas", () => {
		expect(getReplicaState(1, 1)).toBe("running");
		expect(getReplicaState(1, 2)).toBe("degraded");
		expect(getReplicaState(0, 1)).toBe("down");
		expect(getReplicaState(0, 0)).toBe("stopped");
	});

	it("alerts once for a sustained outage and once for recovery", () => {
		const first = getOutageTransition("down", emptyOutage, initial, null);
		expect(first.event).toBeNull();

		const interval = RUNTIME_POLL_INTERVAL_MS / 1000;
		const notified = getOutageTransition("down", first, at(interval), initial);
		expect(notified).toMatchObject({ event: "down", downSince: initial });

		const continued = getOutageTransition(
			"down",
			notified,
			at(2 * interval),
			at(interval),
		);
		expect(continued.event).toBeNull();

		const unknown = getOutageTransition(
			"unknown",
			continued,
			at(3 * interval),
			at(2 * interval),
		);
		expect(unknown).toMatchObject({ event: null, downNotified: true });

		const recovered = getOutageTransition(
			"running",
			unknown,
			at(4 * interval),
			at(3 * interval),
		);
		expect(recovered).toMatchObject({ event: "recovered", ...emptyOutage });
		expect(
			getOutageTransition(
				"running",
				recovered,
				at(5 * interval),
				at(4 * interval),
			).event,
		).toBeNull();
	});

	it("clears unconfirmed outages on unknown observations and ignores stale samples", () => {
		const first = getOutageTransition("down", emptyOutage, initial, null);
		const staleAt = at(RUNTIME_STALE_MS / 1000 + 1);
		expect(getOutageTransition("down", first, staleAt, initial)).toMatchObject({
			event: null,
			downSince: staleAt,
		});
		const unknown = getOutageTransition("unknown", first, at(20), initial);
		expect(
			getOutageTransition("down", unknown, at(60), at(20)).event,
		).toBeNull();

		const alerted = { downSince: initial, downNotified: true };
		expect(
			getOutageTransition("stopped", alerted, at(80), at(60)),
		).toMatchObject({
			event: null,
			...emptyOutage,
		});
	});

	it("reports a rejected replacement without overwriting the successful deployment state", async () => {
		const { observeSwarmApplications } = await import(
			"@dokploy/server/services/application-runtime"
		);
		const app = {
			applicationId: "app",
			appName: "docs",
			name: "Docs",
			serverId: null,
			replicas: 1,
			modeSwarm: null,
			applicationStatus: "done" as const,
		};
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
