import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	running: [] as Record<string, unknown>[],
	cancelled: [] as Record<string, unknown>[],
	updates: [] as { table: unknown; values: Record<string, unknown> }[],
}));

vi.mock("@dokploy/server/db", () => {
	const select = {
		from: () => select,
		leftJoin: () => select,
		where: async () => state.running,
	};
	return {
		db: {
			select: () => select,
			update: (table: unknown) => {
				return {
					set: (values: Record<string, unknown>) => {
						state.updates.push({ table, values });
						return {
							where: () =>
								Object.assign(Promise.resolve([]), {
									returning: async () => state.cancelled,
								}),
						};
					},
				};
			},
		},
	};
});

import {
	applications,
	compose,
	previewDeployments,
} from "@dokploy/server/db/schema";
import { initCancelDeployments } from "@dokploy/server/utils/startup/cancel-deployments";

const statusesWrittenTo = (table: unknown, column: string) =>
	state.updates.filter((u) => u.table === table).map((u) => u.values[column]);

describe("initCancelDeployments", () => {
	beforeEach(() => {
		state.running = [];
		state.cancelled = [];
		state.updates = [];
	});

	it("resets a preview deployment whose deployment row is cancelled", async () => {
		state.running = [
			{ deploymentId: "dep-1", scheduleId: null, scheduleType: null },
		];
		state.cancelled = [
			{
				deploymentId: "dep-1",
				applicationId: null,
				composeId: null,
				previewDeploymentId: "preview-1",
			},
		];

		await initCancelDeployments();

		expect(statusesWrittenTo(previewDeployments, "previewStatus")).toEqual([
			"idle",
		]);
	});

	it("resets services left running before their deployment row was written", async () => {
		await initCancelDeployments();

		expect(statusesWrittenTo(applications, "applicationStatus")).toEqual([
			"idle",
		]);
		expect(statusesWrittenTo(compose, "composeStatus")).toEqual(["idle"]);
		expect(statusesWrittenTo(previewDeployments, "previewStatus")).toEqual([
			"idle",
		]);
	});
});
