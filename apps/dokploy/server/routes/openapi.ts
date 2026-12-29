import type { IncomingMessage, ServerResponse } from "node:http";
import {
	emitAuditEvent,
	OPENAPI_MAX_JSON_BODY_SIZE,
	OPENAPI_MAX_UPLOAD_SIZE,
	requestAuditFields,
	validateApiRequest,
} from "@dokploy/server";
import { createOpenApiNodeHttpHandler } from "@dokploy/trpc-openapi";
import { appRouter } from "@/server/api/root";
import { createTRPCContext } from "@/server/api/trpc";
import { sendJson } from "../http";

const openApiHandler = createOpenApiNodeHttpHandler({
	router: appRouter,
	createContext: (opts) => createTRPCContext(opts as never),
	maxBodySize: OPENAPI_MAX_JSON_BODY_SIZE,
	onError:
		process.env.NODE_ENV === "development"
			? ({ path, error }) => {
					console.error(
						`❌ OpenAPI failed on ${path ?? "<no-path>"}: ${error.message}`,
					);
				}
			: undefined,
});

// Rejected here, these requests never reach the tRPC audit middleware.
const auditRejected = (
	req: IncomingMessage,
	status: number,
	actor?: Awaited<ReturnType<typeof validateApiRequest>>,
) =>
	emitAuditEvent({
		source: "http",
		path: (req.url || "").split("?")[0],
		type: req.method,
		ok: false,
		errorCode: String(status),
		...requestAuditFields(req, actor?.session, actor?.user),
		...(!actor?.session && req.headers["x-api-key"]
			? { authMethod: "apiKey" as const }
			: {}),
	});

export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
	procedurePath: string,
) {
	const result = await validateApiRequest(req);

	if ("rateLimited" in result && result.rateLimited) {
		const { retryAfterSeconds } = result.rateLimited;
		if (retryAfterSeconds) {
			res.setHeader("Retry-After", retryAfterSeconds);
		}
		auditRejected(req, 429);
		sendJson(res, 429, { message: "Rate limit exceeded" });
		return;
	}

	const { session, user } = result;

	if (!user || !session) {
		// Only rejected credentials; anonymous scans would flood the stream.
		if (req.headers["x-api-key"] || req.headers.cookie) auditRejected(req, 401);
		const message =
			"missingOrganization" in result && result.missingOrganization
				? "This API key is not linked to an organization. Create a new API key."
				: "Unauthorized";
		sendJson(res, 401, { message });
		return;
	}

	// getMultipartBody doesn't accept maxBodySize, so we cap it here instead.
	const contentLength = Number(req.headers["content-length"]);
	const isMultipart = req.headers["content-type"]?.startsWith(
		"multipart/form-data",
	);

	if (isMultipart && !Number.isFinite(contentLength)) {
		auditRejected(req, 411, result);
		sendJson(res, 411, { message: "Content-Length required" });
		return;
	}

	const limit = isMultipart
		? OPENAPI_MAX_UPLOAD_SIZE
		: OPENAPI_MAX_JSON_BODY_SIZE;

	if (Number.isFinite(contentLength) && contentLength > limit) {
		auditRejected(req, 413, result);
		sendJson(res, 413, { message: "Payload too large" });
		return;
	}

	const { search } = new URL(req.url ?? "/", "http://localhost");
	// The OpenAPI router matches procedures on paths relative to /api.
	req.url = `/${procedurePath}${search}`;
	await openApiHandler(req, res);
}
