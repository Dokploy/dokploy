import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
	getMcpOAuthConfig,
	getMcpResourceMetadataUrl,
	OPENAPI_MAX_JSON_BODY_SIZE,
	validateRequest,
} from "@dokploy/server";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { createTRPCContext } from "@/server/api/trpc";
import packageInfo from "../../package.json";
import { readBody, sendJson } from "../http";
import { callTool, toolDefinitions } from "../mcp/tools";

export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
) {
	const config = await getMcpOAuthConfig();
	if (!config) return sendJson(res, 404, { error: "Not Found" });

	// Cookies and API keys are ignored: only an app the user approved gets in.
	const { session, user } = await validateRequest(req, { allowOAuth: true });
	if (!user || !session || !("oauthClientId" in session)) {
		const error = req.headers.authorization ? ', error="invalid_token"' : "";
		res.setHeader(
			"WWW-Authenticate",
			`Bearer resource_metadata="${getMcpResourceMetadataUrl(config)}"${error}`,
		);
		return sendJson(res, 401, { error: "Unauthorized" });
	}

	const parsed = await readBody(req, res, OPENAPI_MAX_JSON_BODY_SIZE);
	if (!parsed) return;

	const ctx = await createTRPCContext({ req, res } as never);
	const mcp = createMcpHandler(
		() => {
			const mcpServer = new McpServer({
				name: "dokploy",
				version: packageInfo.version,
			});
			// The tools carry their own JSON schemas and checks, so they skip
			// registerTool and are served by the low-level handlers.
			const { server } = mcpServer;
			server.registerCapabilities({ tools: {} });
			server.setRequestHandler("tools/list", () => ({
				tools: toolDefinitions,
			}));
			server.setRequestHandler("tools/call", ({ params }) =>
				callTool(ctx, params.name, params.arguments),
			);
			return mcpServer;
		},
		// The tools never change, so there is nothing to subscribe to.
		{ maxSubscriptions: 0 },
	);

	try {
		const headers = new Headers();
		for (const [name, value] of Object.entries(req.headers)) {
			if (typeof value === "string") headers.set(name, value);
		}
		const hasBody = req.method !== "GET" && req.method !== "HEAD";
		const response = await mcp.fetch(
			new Request(config.resourceUrl, {
				method: req.method,
				headers,
				body: hasBody ? JSON.stringify(parsed.body ?? null) : undefined,
			}),
			{ parsedBody: parsed.body },
		);
		res.writeHead(response.status, Object.fromEntries(response.headers));
		if (response.body) {
			await pipeline(Readable.fromWeb(response.body as never), res);
		} else {
			res.end();
		}
	} finally {
		await mcp.close();
	}
}
