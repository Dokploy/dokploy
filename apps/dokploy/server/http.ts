import type { IncomingMessage, ServerResponse } from "node:http";

export const sendJson = (
	res: ServerResponse,
	status: number,
	body: unknown,
) => {
	res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
	res.end(JSON.stringify(body));
};

export const sendText = (res: ServerResponse, status: number, body: string) => {
	res.statusCode = status;
	res.end(body);
};

export const redirect = (
	res: ServerResponse,
	status: number,
	location: string,
) => {
	res.writeHead(status, { location });
	res.end();
};

export const getSearchParams = (req: IncomingMessage) =>
	new URL(req.url ?? "/", "http://localhost").searchParams;

// A repeated parameter counts as invalid, like an array in Next's req.query.
export const getQueryParam = (req: IncomingMessage, name: string) => {
	const values = getSearchParams(req).getAll(name);
	return values.length === 1 ? values[0] : undefined;
};

export const getCookie = (req: IncomingMessage, name: string) => {
	for (const part of (req.headers.cookie ?? "").split(";")) {
		const index = part.indexOf("=");
		if (index === -1 || part.slice(0, index).trim() !== name) continue;
		const value = part.slice(index + 1).trim();
		try {
			return decodeURIComponent(value);
		} catch {
			return value;
		}
	}
	return undefined;
};

/** Reads and parses a JSON or urlencoded body, answering 413 and returning null when it exceeds `sizeLimit`. */
export const readBody = async (
	req: IncomingMessage,
	res: ServerResponse,
	sizeLimit: number,
): Promise<{ body: any } | null> => {
	if (req.method === "GET" || req.method === "HEAD") return { body: undefined };
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size <= sizeLimit) chunks.push(chunk);
	}
	if (size > sizeLimit) {
		res.writeHead(413, { "content-type": "text/plain" });
		res.end("Body exceeded size limit");
		return null;
	}
	if (size === 0) return { body: undefined };
	const text = Buffer.concat(chunks).toString("utf8");
	const contentType = req.headers["content-type"] ?? "";
	if (contentType.includes("application/json")) {
		try {
			return { body: JSON.parse(text) };
		} catch {
			return { body: text };
		}
	}
	if (contentType.includes("application/x-www-form-urlencoded")) {
		return { body: Object.fromEntries(new URLSearchParams(text)) };
	}
	return { body: text };
};
