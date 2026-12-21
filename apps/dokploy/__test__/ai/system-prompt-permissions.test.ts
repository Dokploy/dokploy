import { expect, it, vi } from "vitest";

const { canUpdate, lookup, list } = vi.hoisted(() => ({
	canUpdate: vi.fn(),
	lookup: vi.fn(),
	list: vi.fn(),
}));
vi.mock("@dokploy/server/services/permission", async (original) => ({
	...(await original<typeof import("@dokploy/server/services/permission")>()),
	resolvePermissions: async () => ({ ai: { read: true } }),
	hasPermission: canUpdate,
}));
vi.mock("@dokploy/server/services/ai", async (original) => ({
	...(await original<typeof import("@dokploy/server/services/ai")>()),
	getAiSettingById: lookup,
	getAiSettingsByOrganizationId: list,
}));
const { aiRouter } = await import("@/server/api/routers/ai");
const caller = aiRouter.createCaller({
	session: { activeOrganizationId: "org" },
	user: { id: "user", role: "member" },
} as Parameters<typeof aiRouter.createCaller>[0]);
const record = {
	aiId: "one",
	apiKey: "secret",
	systemPrompt: "preferences",
	name: "demo",
};
it("omits credentials and prompts from the list", async () => {
	list.mockResolvedValue([record]);
	expect(await caller.getAll()).toEqual([{ aiId: "one", name: "demo" }]);
	expect(list).toHaveBeenCalledWith("org");
});
it.each([true, false])(
	"limits prompt visibility to editors (update=%s)",
	async (allowed) => {
		lookup.mockResolvedValue(record);
		canUpdate.mockResolvedValue(allowed);
		const result = await caller.one({ aiId: "one" });
		expect(lookup).toHaveBeenCalledWith("one", "org");
		expect(result.apiKey).not.toBe(record.apiKey);
		expect(result.systemPrompt).toBe(allowed ? record.systemPrompt : null);
	},
);
