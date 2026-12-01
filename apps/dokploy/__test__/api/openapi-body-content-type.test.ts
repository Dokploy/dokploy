import type { NextApiRequest, NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	validateRequest: vi.fn(),
	openApiHandler: vi.fn(),
}));

vi.mock("@dokploy/server", () => ({
	emitAuditEvent: vi.fn(),
	OPENAPI_MAX_JSON_BODY_SIZE: 1_000_000,
	OPENAPI_MAX_UPLOAD_SIZE: 1_000_000,
	requestAuditFields: vi.fn(() => ({})),
	validateRequest: mocks.validateRequest,
}));

vi.mock("@dokploy/trpc-openapi", () => ({
	createOpenApiNextHandler: vi.fn(() => mocks.openApiHandler),
}));

vi.mock("@/server/api/root", () => ({ appRouter: {} }));
vi.mock("@/server/api/trpc", () => ({ createTRPCContext: vi.fn() }));

import handler from "@/pages/api/[...trpc]";

const createRequest = (headers: Record<string, string> = {}) =>
	({
		url: "/api/application.stop",
		method: "POST",
		headers,
	}) as unknown as NextApiRequest;

const createResponse = () => {
	const res = {
		setHeader: vi.fn(),
		status: vi.fn(),
		json: vi.fn(),
	} as unknown as NextApiResponse & {
		status: ReturnType<typeof vi.fn>;
		json: ReturnType<typeof vi.fn>;
	};

	res.status.mockImplementation(() => res);
	res.json.mockImplementation(() => res);

	return res;
};

const contentTypeForwardedOnLastCall = () => {
	const [request] = mocks.openApiHandler.mock.lastCall ?? [];
	return (request as NextApiRequest).headers["content-type"];
};

describe("OpenAPI body content type", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.validateRequest.mockResolvedValue({ session: {}, user: {} });
	});

	it("drops the charset parameter before the body is parsed", async () => {
		await handler(
			createRequest({ "content-type": "application/json; charset=utf-8" }),
			createResponse(),
		);
		expect(contentTypeForwardedOnLastCall()).toBe("application/json");

		await handler(
			createRequest({
				"content-type": "application/x-www-form-urlencoded;charset=UTF-8",
			}),
			createResponse(),
		);
		expect(contentTypeForwardedOnLastCall()).toBe(
			"application/x-www-form-urlencoded",
		);
	});

	it("lowercases a media type that differs only in case", async () => {
		await handler(
			createRequest({ "content-type": "Application/JSON" }),
			createResponse(),
		);
		expect(contentTypeForwardedOnLastCall()).toBe("application/json");
	});

	it("leaves multipart boundaries and other media types alone", async () => {
		await handler(
			createRequest({
				"content-type": "multipart/form-data; boundary=----dokploy",
				"content-length": "100",
			}),
			createResponse(),
		);
		expect(contentTypeForwardedOnLastCall()).toBe(
			"multipart/form-data; boundary=----dokploy",
		);

		await handler(
			createRequest({ "content-type": "text/plain; charset=utf-8" }),
			createResponse(),
		);
		expect(contentTypeForwardedOnLastCall()).toBe("text/plain; charset=utf-8");
	});

	it("does not add a content type when the request has none", async () => {
		await handler(createRequest(), createResponse());
		expect(contentTypeForwardedOnLastCall()).toBeUndefined();
	});
});
