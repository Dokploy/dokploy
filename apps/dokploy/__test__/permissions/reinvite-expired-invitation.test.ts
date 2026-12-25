import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	invitationFindFirst: vi.fn(),
	deleteWhere: vi.fn(),
	insertValues: vi.fn(),
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@dokploy/server/db", () => {
	const tx = {
		delete: () => ({ where: mocks.deleteWhere }),
		insert: () => ({
			values: (values: Record<string, unknown>) => {
				mocks.insertValues(values);
				return { returning: async () => [values] };
			},
		}),
	};
	return {
		db: {
			query: {
				user: { findFirst: vi.fn(async () => undefined) },
				invitation: { findFirst: mocks.invitationFindFirst },
				organizationRole: { findFirst: vi.fn(async () => undefined) },
			},
			transaction: (run: (executor: typeof tx) => unknown) => run(tx),
		},
	};
});

vi.mock("@dokploy/server/index", () => ({ IS_CLOUD: false }));

vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(async () => undefined),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));
vi.mock("@/server/api/utils/plan-limits", () => ({
	assertMemberLimit: vi.fn(async () => undefined),
}));

const { organizationRouter } = await import(
	"@/server/api/routers/organization"
);

const HOUR = 60 * 60 * 1000;
const NOW = new Date("2026-01-10T12:00:00.000Z");

const invite = (role = "member") =>
	organizationRouter
		.createCaller({
			user: { id: "caller-1", role: "owner" },
			session: { activeOrganizationId: "org-a" },
		} as never)
		.inviteMember({ email: "Sam@example.com", role });

const render = (where: SQL) => new PgDialect().sqlToQuery(where);

beforeEach(() => {
	vi.clearAllMocks();
	vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
	mocks.invitationFindFirst.mockResolvedValue(undefined);
	return () => vi.useRealTimers();
});

describe("inviteMember with an earlier invitation", () => {
	it("rejects while the earlier invitation is still valid", async () => {
		mocks.invitationFindFirst.mockResolvedValue({ id: "valid" });

		await expect(invite()).rejects.toMatchObject({ code: "CONFLICT" });
		expect(mocks.deleteWhere).not.toHaveBeenCalled();
		expect(mocks.insertValues).not.toHaveBeenCalled();
	});

	it("only looks for invitations that have not expired", async () => {
		await invite();

		const { sql, params } = render(
			mocks.invitationFindFirst.mock.calls[0]?.[0].where,
		);
		expect(sql).toContain('"invitation"."expires_at" > ');
		expect(params).toEqual([
			"org-a",
			"sam@example.com",
			"pending",
			NOW.toISOString(),
		]);
	});

	it("replaces the expired invitation with a new one", async () => {
		await invite();

		const { sql, params } = render(mocks.deleteWhere.mock.calls[0]?.[0]);
		expect(sql).toContain('"invitation"."expires_at" <= ');
		expect(params).toEqual([
			"org-a",
			"sam@example.com",
			"pending",
			NOW.toISOString(),
		]);
		expect(mocks.insertValues).toHaveBeenCalledWith(
			expect.objectContaining({
				organizationId: "org-a",
				email: "sam@example.com",
				status: "pending",
				expiresAt: new Date(NOW.getTime() + 48 * HOUR),
			}),
		);
	});

	it("keeps the expired invitation when the new one is refused", async () => {
		await expect(invite("missing-role")).rejects.toMatchObject({
			code: "NOT_FOUND",
		});
		expect(mocks.deleteWhere).not.toHaveBeenCalled();
	});
});
