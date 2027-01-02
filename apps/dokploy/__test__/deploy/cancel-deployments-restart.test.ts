import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	running: [] as Record<string, unknown>[],
	cancelled: [] as Record<string, unknown>[],
	updates: [] as {
		table: unknown;
		values: Record<string, unknown>;
		where?: SQL;
	}[],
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
			update: (table: unknown) => ({
				set: (values: Record<string, unknown>) => ({
					where: (where: SQL) => {
						state.updates.push({ table, values, where });
						return Object.assign(Promise.resolve([]), {
							returning: async () => state.cancelled,
						});
					},
				}),
			}),
		},
	};
});

import {
	applications,
	compose,
	deployments,
	previewDeployments,
} from "@dokploy/server/db/schema";
import { initCancelDeployments } from "@dokploy/server/utils/startup/cancel-deployments";

const dialect = new PgDialect();

const updatesTo = (table: unknown) =>
	state.updates
		.filter((u) => u.table === table)
		.map((u) => ({
			values: u.values,
			where: u.where && dialect.sqlToQuery(u.where),
		}));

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

		expect(updatesTo(previewDeployments)).toEqual([
			{
				values: { previewStatus: "idle" },
				where: expect.objectContaining({
					sql: '("preview_deployments"."previewStatus" = $1 or "preview_deployments"."previewDeploymentId" in ($2))',
					params: ["running", "preview-1"],
				}),
			},
		]);
	});

	it("only resets services that are still running when no deployment row exists", async () => {
		await initCancelDeployments();

		expect(updatesTo(deployments)).toEqual([]);
		expect(updatesTo(applications)).toEqual([
			{
				values: { applicationStatus: "idle" },
				where: expect.objectContaining({
					sql: '"application"."applicationStatus" = $1',
					params: ["running"],
				}),
			},
		]);
		expect(updatesTo(compose)).toEqual([
			{
				values: { composeStatus: "idle" },
				where: expect.objectContaining({
					sql: '"compose"."composeStatus" = $1',
					params: ["running"],
				}),
			},
		]);
		expect(updatesTo(previewDeployments)).toEqual([
			{
				values: { previewStatus: "idle" },
				where: expect.objectContaining({
					sql: '"preview_deployments"."previewStatus" = $1',
					params: ["running"],
				}),
			},
		]);
	});
});
