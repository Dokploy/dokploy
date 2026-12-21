import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	limitRows: [] as { membershipLimit: number }[],
	memberTotal: 0,
	lockedOrganization: vi.fn(),
	inserted: [] as string[],
	insertedValues: [] as Record<string, unknown>[],
	existingMember: undefined as { id: string } | undefined,
}));

// select().from(organization).where().for("update") reads the limit;
// select().from(member).where() counts the members.
const select = () => ({
	from: () => ({
		where: () =>
			Object.assign(Promise.resolve([{ total: state.memberTotal }]), {
				for: async (strength: string) => {
					state.lockedOrganization(strength);
					return state.limitRows;
				},
			}),
	}),
});

const insert = () => ({
	values: (values: Record<string, unknown>) => {
		state.insertedValues.push(values);
		state.inserted.push(
			"organizationId" in values
				? "member"
				: "email" in values
					? "user"
					: "account",
		);
		return Object.assign(Promise.resolve(), {
			returning: async () => [{ id: "user-new", email: values.email }],
		});
	},
});

const tx = {
	select,
	insert,
	query: {
		user: { findFirst: vi.fn(async () => undefined) },
		member: { findFirst: vi.fn(async () => state.existingMember) },
	},
	update: () => ({ set: () => ({ where: async () => undefined }) }),
};

vi.mock("@dokploy/server/db", () => ({
	db: {
		select,
		transaction: async (fn: (executor: typeof tx) => Promise<unknown>) =>
			fn(tx),
	},
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	auth: {},
	validateRequest: vi.fn(),
}));

const { hasRoomForNewMember, joinOrganizationWithinLimit } = await import(
	"@dokploy/server/services/organization"
);
const { createOrganizationUserWithCredentials } = await import(
	"@dokploy/server/services/user"
);

const createUser = () =>
	createOrganizationUserWithCredentials({
		organizationId: "org-1",
		email: "New@Example.com",
		password: "secret-password",
		role: "member",
	});

beforeEach(() => {
	state.limitRows = [{ membershipLimit: 2 }];
	state.memberTotal = 0;
	state.lockedOrganization.mockReset();
	state.inserted = [];
	state.insertedValues = [];
	state.existingMember = undefined;
});

describe("hasRoomForNewMember", () => {
	it("allows a join below the limit", async () => {
		state.memberTotal = 1;
		await expect(hasRoomForNewMember("org-1")).resolves.toBe(true);
	});

	it("counts the owner, so a limit of 1 with an owner is full", async () => {
		state.limitRows = [{ membershipLimit: 1 }];
		state.memberTotal = 1;
		await expect(hasRoomForNewMember("org-1")).resolves.toBe(false);
	});

	it("refuses a join when the count is above a lowered limit", async () => {
		state.memberTotal = 5;
		await expect(hasRoomForNewMember("org-1")).resolves.toBe(false);
	});

	it("locks the organization row while counting", async () => {
		await hasRoomForNewMember("org-1");
		expect(state.lockedOrganization).toHaveBeenCalledWith("update");
	});

	it("falls back to the default limit of 100 when the organization is missing", async () => {
		state.limitRows = [];
		state.memberTotal = 99;
		await expect(hasRoomForNewMember("missing")).resolves.toBe(true);
		state.memberTotal = 100;
		await expect(hasRoomForNewMember("missing")).resolves.toBe(false);
	});
});

describe("createOrganizationUserWithCredentials", () => {
	it("creates the user and the membership while there is room", async () => {
		state.memberTotal = 1;
		await expect(createUser()).resolves.toMatchObject({ role: "member" });
		expect(state.inserted).toEqual(["user", "account", "member"]);
	});

	it("rejects the join before creating anything when the organization is full", async () => {
		state.limitRows = [{ membershipLimit: 1 }];
		state.memberTotal = 1;
		await expect(createUser()).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "This organization has reached its member limit",
		});
		expect(state.inserted).toEqual([]);
	});
});

describe("joinOrganizationWithinLimit", () => {
	const join = () =>
		joinOrganizationWithinLimit({
			userId: "user-1",
			organizationId: "org-1",
			role: "member",
			isDefault: false,
		});

	it("adds a non-member while there is room, under the row lock", async () => {
		state.memberTotal = 1;
		await expect(join()).resolves.toBe("joined");
		expect(state.lockedOrganization).toHaveBeenCalledWith("update");
		expect(state.insertedValues).toEqual([
			expect.objectContaining({
				userId: "user-1",
				organizationId: "org-1",
				role: "member",
				isDefault: false,
			}),
		]);
	});

	it("refuses a non-member when the organization is full", async () => {
		state.limitRows = [{ membershipLimit: 2 }];
		state.memberTotal = 2;
		await expect(join()).resolves.toBe("full");
		expect(state.inserted).toEqual([]);
	});

	it("lets an existing member through even above a lowered limit", async () => {
		state.limitRows = [{ membershipLimit: 1 }];
		state.memberTotal = 5;
		state.existingMember = { id: "member-1" };
		await expect(join()).resolves.toBe("already-member");
		expect(state.inserted).toEqual([]);
	});
});
