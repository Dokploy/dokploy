import { beforeEach, describe, expect, it, vi } from "vitest";

const { findFirst, generateText } = vi.hoisted(() => ({
	findFirst: vi.fn(),
	generateText: vi.fn(),
}));
vi.mock("@dokploy/server/db", () => ({ db: { query: { ai: { findFirst } } } }));
vi.mock("@dokploy/server/services/permission", async (original) => ({
	...(await original<typeof import("@dokploy/server/services/permission")>()),
	checkPermission: vi.fn(),
}));
vi.mock("@dokploy/server/services/web-server-settings", async (original) => ({
	...(await original<
		typeof import("@dokploy/server/services/web-server-settings")
	>()),
	getWebServerSettings: async () => ({ serverIp: "192.0.2.1" }),
}));
vi.mock("@dokploy/server/utils/ai/select-ai-provider", () => ({
	selectAIProvider: async () => (model: string) => model,
}));
vi.mock("ai", async (original) => ({
	...(await original<typeof import("ai")>()),
	generateText,
}));

const { aiRouter } = await import("@/server/api/routers/ai");
const { suggestVariants } = await import("@dokploy/server/services/ai");
const caller = aiRouter.createCaller({
	session: { activeOrganizationId: "org" },
	user: { id: "user", role: "member" },
} as Parameters<typeof aiRouter.createCaller>[0]);

const preferences = "Explain failures in Turkish.";
const logs = "ERROR: connection refused on port 5432";
const input = "Deploy a dedicated Redis cache";
const aiId = "provider";

describe.each([
	{
		task: "runtime logs",
		content: logs,
		instruction: "runtime/container logs",
		run: () => caller.analyzeLogs({ aiId, context: "runtime", logs }),
	},
	{
		task: "build logs",
		content: logs,
		instruction: "build/deployment logs",
		run: () => caller.analyzeLogs({ aiId, context: "build", logs }),
	},
	{
		task: "deployment suggestions",
		content: input,
		instruction: "generate up to 3 deployment suggestions",
		run: () => suggestVariants({ aiId, organizationId: "org", input }),
	},
])("$task", ({ content, instruction, run }) => {
	beforeEach(() => {
		vi.clearAllMocks();
		generateText.mockResolvedValue({
			text: "Analysis",
			output: { suggestions: [{ dockerCompose: "services: {}" }] },
		});
	});
	async function request(systemPrompt: string | null) {
		findFirst.mockResolvedValueOnce({
			aiId,
			isEnabled: true,
			model: "test-model",
			systemPrompt,
		});
		await run();
		expect(generateText).toHaveBeenCalledOnce();
		const options = generateText.mock.calls[0]?.[0];
		if (content === input) expect(options.output).toBeDefined();
		return options;
	}
	it("sends provider preferences and task instructions separately from user data", async () => {
		const { system, prompt } = await request(preferences);
		expect(system).toContain(preferences);
		expect(system).toContain(instruction);
		expect(system).not.toContain(content);
		expect(prompt.trim()).toBe(content);
	});
	it.each([null, "", "   "])(
		"preserves the original single prompt for %j",
		async (value) => {
			const { system, prompt } = await request(value);
			expect(system).toBeUndefined();
			expect(prompt).toContain(instruction);
			expect(prompt.trim().endsWith(content)).toBe(true);
		},
	);
});
