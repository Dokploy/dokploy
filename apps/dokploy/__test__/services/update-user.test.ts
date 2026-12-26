import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	existingUser: {
		id: "user-1",
		firstName: "Ada",
		lastName: "Lovelace",
		email: "ada@example.com",
		image: null,
	},
	findFirst: vi.fn(),
	set: vi.fn(),
	update: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			user: { findFirst: mocks.findFirst },
			invitation: { findFirst: vi.fn(async () => undefined) },
		},
		update: mocks.update,
	},
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	auth: { createApiKey: vi.fn() },
}));

const { updateUser } = await import("@dokploy/server/services/user");

type UserUpdate = Parameters<typeof updateUser>[1];

beforeEach(() => {
	vi.clearAllMocks();
	mocks.findFirst.mockResolvedValue(mocks.existingUser);
	mocks.update.mockImplementation(() => ({
		set: (values: Record<string, unknown>) => {
			mocks.set(values);
			return {
				where: () => ({
					returning: async () => [{ ...mocks.existingUser, ...values }],
				}),
			};
		},
	}));
});

describe("updateUser", () => {
	it("skips the profile update for a password-only change", async () => {
		const result = await updateUser("user-1", {
			currentPassword: "OldPassw0rd!",
			password: "Str0ng!Passw0rd",
		} as UserUpdate);

		expect(mocks.update).not.toHaveBeenCalled();
		expect(result).toEqual(mocks.existingUser);
	});

	it("skips the profile update when there is nothing to update", async () => {
		const result = await updateUser("user-1", {});

		expect(mocks.update).not.toHaveBeenCalled();
		expect(result).toEqual(mocks.existingUser);
	});

	it("only writes profile columns when they come with a password change", async () => {
		const result = await updateUser("user-1", {
			firstName: "Grace",
			currentPassword: "OldPassw0rd!",
			password: "Str0ng!Passw0rd",
		} as UserUpdate);

		expect(mocks.set).toHaveBeenCalledWith({ firstName: "Grace" });
		expect(result?.firstName).toBe("Grace");
	});

	it("still updates profile fields", async () => {
		const result = await updateUser("user-1", {
			firstName: "Grace",
			lastName: "Hopper",
			email: "ada@example.com",
			image: null,
		});

		expect(mocks.set).toHaveBeenCalledWith({
			firstName: "Grace",
			lastName: "Hopper",
			email: "ada@example.com",
			image: null,
		});
		expect(result?.lastName).toBe("Hopper");
	});
});
