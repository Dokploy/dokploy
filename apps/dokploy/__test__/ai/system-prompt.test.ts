import { apiCreateAi, apiUpdateAi } from "@dokploy/server/db/schema/ai";
import { buildAiPrompt } from "@dokploy/server/utils/ai/system-prompt";
import { describe, expect, it } from "vitest";

describe("provider system prompts", () => {
	const provider = {
		name: "Demo",
		apiUrl: "https://example.com/v1",
		model: "demo",
		apiKey: "test",
		isEnabled: true,
	};
	it.each([undefined, null, "", "   "])(
		"keeps the original request for %j",
		(value) => {
			expect(buildAiPrompt("Analyze: ", "log", value)).toEqual({
				prompt: "Analyze: log",
			});
		},
	);
	it("keeps untrusted logs out of the system message", () => {
		const request = buildAiPrompt(
			"Analyze logs",
			"untrusted input",
			"Use Turkish",
		);
		expect(request.system).toContain("Analyze logs");
		expect(request.system).toContain("Use Turkish");
		expect(request.system).not.toContain("untrusted input");
		expect(request.prompt).toBe("untrusted input");
	});
	it("accepts legacy configurations and trims preferences", () => {
		expect(apiCreateAi.parse(provider).systemPrompt).toBeUndefined();
		expect(
			apiCreateAi.parse({ ...provider, systemPrompt: "  concise  " })
				.systemPrompt,
		).toBe("concise");
	});
	it("distinguishes clearing a prompt from omitting it", () => {
		expect(apiUpdateAi.parse({ aiId: "one" }).systemPrompt).toBeUndefined();
		expect(
			apiUpdateAi.parse({ aiId: "one", systemPrompt: "  " }).systemPrompt,
		).toBeNull();
	});
	it("applies the same length limit on creation and update", () => {
		const systemPrompt = "a".repeat(4001);
		expect(apiCreateAi.safeParse({ ...provider, systemPrompt }).success).toBe(
			false,
		);
		expect(apiUpdateAi.safeParse({ aiId: "one", systemPrompt }).success).toBe(
			false,
		);
	});
});
