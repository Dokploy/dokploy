import type { IncomingMessage, ServerResponse } from "node:http";

// The query is signed. The UI router re-serializes search params, which can
// change values such as a numeric-looking state, so it travels as one opaque value.
export default function handler(
	req: IncomingMessage,
	res: ServerResponse,
	page: string,
) {
	const { search } = new URL(req.url ?? "/", "http://localhost");
	const request = Buffer.from(search.slice(1)).toString("base64url");
	const target = page === "login" ? "/" : "/mcp-consent";
	res.writeHead(302, {
		Location: `${target}?mcp=${request}`,
		"Cache-Control": "no-store",
	});
	res.end();
}
