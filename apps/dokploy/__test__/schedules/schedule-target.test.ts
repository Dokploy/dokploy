import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	schedule: {} as Record<string, unknown>,
	checkedServices: [] as string[],
	created: [] as Record<string, unknown>[],
	updated: [] as Record<string, unknown>[],
}));

vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(),
	checkServicePermissionAndAccess: vi.fn((_ctx: unknown, id: string) => {
		state.checkedServices.push(id);
		if (id === "foreign-app") throw new Error("no access to this service");
	}),
	findMemberByUserId: vi.fn(),
}));

vi.mock("@dokploy/server/services/schedule", async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	assertHostScheduleAccess: vi.fn(),
	findScheduleById: vi.fn(() => Promise.resolve({ ...state.schedule })),
	createSchedule: vi.fn((input: Record<string, unknown>) => {
		state.created.push(input);
		return Promise.resolve({ ...input, scheduleId: "new", enabled: false });
	}),
	updateSchedule: vi.fn((input: Record<string, unknown>) => {
		state.updated.push(input);
		return Promise.resolve({ ...state.schedule, ...input, enabled: false });
	}),
}));

// Both specifiers resolve to the same module, so they must get the same mock.
const serverMock = vi.hoisted(
	() => async (importOriginal: () => Promise<Record<string, unknown>>) => ({
		...(await importOriginal()),
		removeScheduleJob: vi.fn(),
		scheduleJob: vi.fn(),
		runCommand: vi.fn(() =>
			Promise.resolve({ status: "done", deploymentId: "d", logPath: "/tmp/x" }),
		),
	}),
);
vi.mock("@dokploy/server", serverMock);
vi.mock("@dokploy/server/index", serverMock);
vi.mock("@/server/api/utils/audit", () => ({ audit: vi.fn() }));
vi.mock("@/server/api/utils/plan-limits", () => ({
	assertScheduledJobLimit: vi.fn(),
}));
vi.mock("@/server/utils/backup", () => ({
	removeJob: vi.fn(),
	schedule: vi.fn(),
	updateJob: vi.fn(),
}));

const { scheduleRouter } = await import("@/server/api/routers/schedule");

const caller = scheduleRouter.createCaller({
	user: { id: "user-1", email: "member@example.com", role: "member" },
	session: { activeOrganizationId: "org-a" },
} as never);

const base = {
	name: "job",
	cronExpression: "* * * * *",
	command: "id",
	serviceName: "db",
};

beforeEach(() => {
	state.checkedServices.length = 0;
	state.created.length = 0;
	state.updated.length = 0;
	state.schedule = {
		scheduleId: "schedule-1",
		...base,
		scheduleType: "application",
		applicationId: "own-app",
		composeId: null,
		serverId: null,
	};
});

describe("schedule.create target", () => {
	it("rejects an extra service id next to the one scheduleType selects", async () => {
		await expect(
			caller.create({
				...base,
				scheduleType: "compose",
				applicationId: "own-app",
				composeId: "victim-compose",
			}),
		).rejects.toThrow("must target exactly one compose");
		expect(state.created).toHaveLength(0);
	});

	it("rejects a serverId on a service schedule", async () => {
		await expect(
			caller.create({
				...base,
				scheduleType: "application",
				applicationId: "own-app",
				serverId: "victim-server",
			}),
		).rejects.toThrow("must target exactly one application");
	});

	it("rejects a server schedule without a serverId", async () => {
		await expect(
			caller.create({ ...base, scheduleType: "server" }),
		).rejects.toThrow("must target exactly one server");
	});

	it("authorizes the id that scheduleType selects", async () => {
		await caller.create({
			...base,
			scheduleType: "compose",
			composeId: "some-compose",
		});
		expect(state.checkedServices).toEqual(["some-compose"]);
		expect(state.created).toHaveLength(1);
	});
});

describe("schedule.update target", () => {
	it.each([
		{ composeId: "victim-compose" },
		{ applicationId: "victim-app" },
		{ serverId: "victim-server" },
		{ scheduleType: "compose" as const },
	])("rejects changing the target: %o", async (change) => {
		await expect(
			caller.update({
				...base,
				scheduleId: "schedule-1",
				scheduleType: "application",
				applicationId: "own-app",
				...change,
			}),
		).rejects.toThrow("cannot be changed");
		expect(state.updated).toHaveLength(0);
	});

	it("checks access before revealing whether the target matches", async () => {
		state.schedule = { ...state.schedule, applicationId: "foreign-app" };
		await expect(
			caller.update({
				...base,
				scheduleId: "schedule-1",
				scheduleType: "application",
				applicationId: "guessed-app",
			}),
		).rejects.toThrow("no access to this service");
	});

	it("accepts the same target the UI sends and keeps the stored ids", async () => {
		await caller.update({
			...base,
			scheduleId: "schedule-1",
			scheduleType: "application",
			applicationId: "own-app",
			command: "echo changed",
		});
		expect(state.checkedServices).toEqual(["own-app"]);
		expect(state.updated[0]).toMatchObject({
			command: "echo changed",
			scheduleType: "application",
			applicationId: "own-app",
			composeId: null,
			serverId: null,
		});
	});
});

describe("stored rows with mismatched ids", () => {
	it("runManually authorizes the service scheduleType selects", async () => {
		state.schedule = {
			...state.schedule,
			scheduleType: "compose",
			applicationId: "own-app",
			composeId: "victim-compose",
		};
		await caller.runManually({ scheduleId: "schedule-1" });
		expect(state.checkedServices).toEqual(["victim-compose"]);
	});
});

describe("schedule cron expression and timezone", () => {
	const job = {
		...base,
		scheduleType: "application" as const,
		applicationId: "own-app",
	};
	const update = { ...job, scheduleId: "schedule-1" };

	it.each([
		["every night at 2", undefined],
		["   ", undefined],
		["99 99 * * *", undefined],
		["0 0 31 2 *", undefined],
		["*/5 * * * *", "Mars/Phobos"],
	])("rejects %s in %s before saving", async (cronExpression, timezone) => {
		await expect(
			caller.create({ ...job, cronExpression, timezone }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(state.created).toHaveLength(0);
	});

	it.each([
		["*/5 * * * *", undefined],
		["*/10 * * * * *", undefined],
		["0 2 * * *", "Asia/Kolkata"],
	])("accepts %s in %s", async (cronExpression, timezone) => {
		await caller.create({ ...job, cronExpression, timezone });
		expect(state.created).toHaveLength(1);
	});

	it("rejects an invalid change even when disabled", async () => {
		await expect(
			caller.update({
				...update,
				cronExpression: "99 99 * * *",
				enabled: false,
			}),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(state.updated).toHaveLength(0);
	});

	it("uses the stored timezone unless it is explicitly cleared", async () => {
		state.schedule.timezone = "Mars/Phobos";
		await expect(caller.update(update)).rejects.toMatchObject({
			code: "BAD_REQUEST",
		});
		expect(state.updated).toHaveLength(0);
		await caller.update({ ...update, timezone: null });
		expect(state.updated[0]).toMatchObject({ timezone: null });
	});

	it("lets an old invalid schedule be disabled but not re-enabled", async () => {
		const cronExpression = "every night at 2";
		state.schedule.cronExpression = cronExpression;
		await caller.update({ ...update, cronExpression, enabled: false });
		await expect(
			caller.update({ ...update, cronExpression, enabled: true }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(state.updated).toHaveLength(1);
	});
});
