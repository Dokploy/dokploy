import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";

const validateApiRequest = vi.hoisted(() => vi.fn());

vi.mock("@dokploy/server", () => ({
	emitAuditEvent: vi.fn(),
	requestAuditFields: () => ({}),
	validateApiRequest,
	OPENAPI_MAX_JSON_BODY_SIZE: 1,
	OPENAPI_MAX_UPLOAD_SIZE: 1,
}));
vi.mock("@dokploy/trpc-openapi", () => ({
	createOpenApiNodeHttpHandler: () => vi.fn(),
}));
vi.mock("@/server/api/root", () => ({ appRouter: {} }));
vi.mock("@/server/api/trpc", () => ({ createTRPCContext: vi.fn() }));

import handler from "@/server/routes/openapi";

const call = async (result: unknown) => {
	validateApiRequest.mockResolvedValueOnce(result);
	const req = {
		url: "/api/project.all",
		method: "GET",
		headers: { "x-api-key": "key" },
	} as unknown as IncomingMessage;
	const res = { writeHead: vi.fn(), end: vi.fn() };
	await handler(req, res as unknown as ServerResponse, "project.all");
	return {
		status: res.writeHead.mock.calls[0]?.[0],
		body: JSON.parse(res.end.mock.calls[0]?.[0]),
	};
};

describe("openapi handler 401", () => {
	it("tells the caller when an API key has no organization", async () => {
		const { status, body } = await call({
			session: null,
			user: null,
			missingOrganization: true,
		});
		expect(status).toBe(401);
		expect(body.message).toContain("not linked to an organization");
	});

	it("keeps the plain message for other rejected credentials", async () => {
		const { status, body } = await call({ session: null, user: null });
		expect(status).toBe(401);
		expect(body).toEqual({ message: "Unauthorized" });
	});
});
