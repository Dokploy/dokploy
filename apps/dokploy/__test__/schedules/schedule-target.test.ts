import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	schedule: {} as Record<string, unknown>,
	isCloud: false,
	removeJob: vi.fn(),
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
		get IS_CLOUD() {
			return state.isCloud;
		},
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
	removeJob: state.removeJob,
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
	state.isCloud = false;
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

const databaseTypes = [
	"postgres",
	"mysql",
	"mariadb",
	"mongo",
	"redis",
	"libsql",
] as const;

describe.each(databaseTypes)("%s schedules", (type) => {
	const idKey = `${type}Id`;

	it("authorizes the database it targets", async () => {
		await caller.create({ ...base, scheduleType: type, [idKey]: "own-db" });
		expect(state.checkedServices).toEqual(["own-db"]);
		expect(state.created[0]).toMatchObject({
			scheduleType: type,
			[idKey]: "own-db",
		});
	});

	it.each([
		{},
		{ applicationId: "own-app" },
		{ [idKey]: "own-db", applicationId: "own-app" },
		{ [idKey]: "own-db", serverId: "victim-server" },
		{ [type === "redis" ? "mysqlId" : "redisId"]: "victim-db" },
	])("rejects any other target: %o", async (target) => {
		await expect(
			caller.create({ ...base, scheduleType: type, ...target }),
		).rejects.toThrow(`must target exactly one ${type}`);
		expect(state.created).toHaveLength(0);
	});

	it("refuses a database id on an application schedule", async () => {
		await expect(
			caller.create({
				...base,
				scheduleType: "application",
				applicationId: "own-app",
				[idKey]: "victim-db",
			}),
		).rejects.toThrow("must target exactly one application");
	});

	it("cannot be moved to another database", async () => {
		state.schedule = {
			...state.schedule,
			scheduleType: type,
			applicationId: null,
			[idKey]: "own-db",
		};
		await expect(
			caller.update({
				...base,
				scheduleId: "schedule-1",
				scheduleType: type,
				[idKey]: "victim-db",
			}),
		).rejects.toThrow("cannot be changed");
		expect(state.updated).toHaveLength(0);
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

describe("disabling a schedule in the cloud", () => {
	it("removes the job under the cron and timezone it was registered with", async () => {
		state.isCloud = true;
		state.schedule = { ...state.schedule, timezone: "UTC" };
		await caller.update({
			...base,
			scheduleId: "schedule-1",
			cronExpression: "0 5 * * *",
			timezone: "Asia/Kolkata",
			enabled: false,
		});
		expect(state.removeJob).toHaveBeenCalledWith({
			type: "schedule",
			scheduleId: "schedule-1",
			cronSchedule: "* * * * *",
			timezone: "UTC",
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
