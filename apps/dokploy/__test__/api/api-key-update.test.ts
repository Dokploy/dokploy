import { updateApiKey } from "@dokploy/server/services/user";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { apiKeyUpdateSchema, refillSettings } from "@/lib/api-keys";

const { set, where, returning } = vi.hoisted(() => ({
	set: vi.fn(),
	where: vi.fn(),
	returning: vi.fn(),
}));
vi.mock("@dokploy/server/db", () => ({ db: { update: () => ({ set }) } }));
vi.mock("@dokploy/server/lib/auth", () => ({ auth: {} }));

describe("API key updates", () => {
	it.each([
		{},
		{ name: "" },
		{ name: "x".repeat(33) },
		{ enabled: "false" },
		{ key: "secret" },
		{ referenceId: "other" },
		{ metadata: {} },
		{ prefix: "new" },
		{ remaining: -1 },
		{ rateLimitMax: 0 },
		{ refillInterval: 1.5 },
		{ refillAmount: 2147483648 },
	])("rejects invalid changes %j", (changes) => {
		expect(
			apiKeyUpdateSchema.safeParse({ apiKeyId: "id", ...changes }).success,
		).toBe(false);
	});
	it.each([
		{ enabled: false },
		{ enabled: true },
		{ remaining: 0 },
		{ remaining: null },
		{ expiresAt: null },
		{ expiresAt: new Date() },
		{ name: "Updated" },
	])("preserves partial changes %j", (changes) => {
		const input = { apiKeyId: "id", ...changes };
		expect(apiKeyUpdateSchema.parse(input)).toEqual(input);
	});
	it("limits writes to the owner and leaves credentials, counters and expiration untouched", async () => {
		set.mockReturnValue({ where });
		where.mockReturnValue({ returning });
		returning.mockResolvedValue([]);
		expect(
			await updateApiKey("owner", "key-id", { enabled: false }),
		).toBeUndefined();
		const query = new PgDialect().sqlToQuery(where.mock.calls[0]?.[0]);
		expect(query.params).toEqual(["key-id", "owner"]);
		expect(query.sql).toContain("reference_id");
		expect(
			Object.fromEntries(
				Object.entries(set.mock.calls[0]?.[0]).filter(
					([, v]) => v !== undefined,
				),
			),
		).toEqual({ enabled: false, updatedAt: expect.any(Date) });
	});
});

describe("refill settings", () => {
	it.each([0, null])("clears the interval when the amount is %s", (amount) => {
		const input = {
			apiKeyId: "id",
			name: "Updated",
			...refillSettings(amount, 60000),
		};
		expect(apiKeyUpdateSchema.parse(input)).toEqual({
			apiKeyId: "id",
			name: "Updated",
			refillAmount: null,
			refillInterval: null,
		});
	});
	it("keeps positive refill settings", () => {
		expect(refillSettings(10, 60000)).toEqual({
			refillAmount: 10,
			refillInterval: 60000,
		});
	});
});
