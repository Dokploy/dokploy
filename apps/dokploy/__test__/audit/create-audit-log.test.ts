import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ values: vi.fn() }));

vi.mock("@dokploy/server/db", () => ({
	db: { insert: () => ({ values: mocks.values }) },
}));

vi.mock("@dokploy/server/services/proprietary/license-key", () => ({
	hasValidLicense: async () => true,
}));

import { createAuditLog } from "@dokploy/server/services/proprietary/audit-log";

describe("createAuditLog", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	const update = (status: "success" | "denied") => {
		const readCurrent = vi.fn(async () => ({ role: "admin" }));
		return {
			readCurrent,
			done: createAuditLog({
				organizationId: "org-1",
				userId: "user-1",
				userEmail: "a@example.com",
				userRole: "member",
				action: "update",
				resourceType: "user",
				status,
				snapshot: { id: "m-1", row: { role: "member" }, readCurrent },
			}),
		};
	};

	it("stores what changed when the action succeeds", async () => {
		await update("success").done;
		expect(mocks.values.mock.calls[0]?.[0].changes).toEqual([
			{ field: "role", before: "member", after: "admin" },
		]);
	});

	it("never reads or stores the row of a denied action", async () => {
		const { readCurrent, done } = update("denied");
		await done;
		expect(readCurrent).not.toHaveBeenCalled();
		expect(mocks.values.mock.calls[0]?.[0]).toMatchObject({
			status: "denied",
			changes: undefined,
		});
	});
});
