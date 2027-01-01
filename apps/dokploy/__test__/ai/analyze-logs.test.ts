import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";

const mockGetAiSettingById = vi.hoisted(() => vi.fn());

vi.mock("@dokploy/server/services/ai", () => ({
	getAiSettingById: mockGetAiSettingById,
}));

vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(async () => undefined),
	hasPermission: vi.fn(async () => true),
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

const { aiRouter } = await import("@/server/api/routers/ai");

const caller = aiRouter.createCaller({
	session: { activeOrganizationId: "org-1" },
	user: { id: "user-1", email: "user@example.com", role: "owner" },
} as Parameters<typeof aiRouter.createCaller>[0]);

const analyze = () =>
	caller.analyzeLogs({ aiId: "ai-1", logs: "some logs", context: "runtime" });

const completion = (content: string, finishReason = "stop") =>
	JSON.stringify({
		id: "1",
		object: "chat.completion",
		created: 1,
		model: "test-model",
		choices: [
			{
				index: 0,
				message: { role: "assistant", content },
				finish_reason: finishReason,
			},
		],
	});

describe("analyzing logs with a custom AI provider", () => {
	let server: Server;
	let response = { status: 200, body: "" };

	beforeAll(async () => {
		server = createServer((req, res) => {
			req.resume();
			res.writeHead(response.status, "", {
				"content-type": "application/json",
				"retry-after-ms": "1",
			});
			res.end(response.body);
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
	});

	afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

	beforeEach(() => {
		const { port } = server.address() as AddressInfo;
		mockGetAiSettingById.mockResolvedValue({
			aiId: "ai-1",
			name: "My gateway",
			model: "test-model",
			apiUrl: `http://127.0.0.1:${port}/v1`,
			apiKey: "sk-test",
			isEnabled: true,
		});
	});

	it("returns the analysis", async () => {
		response = { status: 200, body: completion("All good") };
		await expect(analyze()).resolves.toEqual({ analysis: "All good" });
	});

	it.each([
		["an empty body", ""],
		["an empty completion", completion("")],
		["a whitespace-only completion", completion(" \n")],
	])("reports an empty response for %s", async (_case, body) => {
		response = { status: 200, body };
		await expect(analyze()).rejects.toThrow(
			"My gateway (test-model) returned an empty response",
		);
	});

	it("explains when the output limit left no room for an answer", async () => {
		response = { status: 200, body: completion("", "length") };
		await expect(analyze()).rejects.toThrow(
			"My gateway (test-model) reached its output limit before writing an answer",
		);
	});

	it("reports an unreadable response without exposing its body", async () => {
		response = { status: 200, body: "<html>internal page</html>" };
		const error = await analyze().catch((e: Error) => e);
		expect(error).toBeInstanceOf(Error);
		expect((error as Error).message).toContain(
			"My gateway (test-model) returned a response Dokploy couldn't read (HTTP 200)",
		);
		expect((error as Error).message).not.toContain("internal page");
	});

	it("reports the status when a failed request has no message", async () => {
		response = { status: 429, body: "" };
		await expect(analyze()).rejects.toThrow(
			"My gateway (test-model) returned HTTP 429",
		);
	});

	it("keeps the provider's own error message", async () => {
		response = { status: 401, body: '{"error":{"message":"Invalid key"}}' };
		await expect(analyze()).rejects.toThrow("Invalid key");
	});
});
