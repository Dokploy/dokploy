import type { IncomingMessage, ServerResponse } from "node:http";
import { buffer } from "node:stream/consumers";
import type { NextParams } from "../src/lib/next-path";

type NextApiHandler = (req: any, res: any) => unknown | Promise<unknown>;

type BodyParserConfig = boolean | { sizeLimit?: string | number } | undefined;

export interface NextApiModule {
	default: NextApiHandler;
	config?: { api?: { bodyParser?: BodyParserConfig } };
}

const DEFAULT_SIZE_LIMIT = 1024 * 1024;

const parseSize = (limit: string | number | undefined) => {
	if (limit === undefined) return DEFAULT_SIZE_LIMIT;
	if (typeof limit === "number") return limit;
	const match = limit
		.trim()
		.toLowerCase()
		.match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/);
	if (!match?.[1]) return DEFAULT_SIZE_LIMIT;
	const units = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 } as const;
	return Number(match[1]) * units[(match[2] ?? "b") as keyof typeof units];
};

export const parseCookies = (header: string | undefined) => {
	const cookies: Record<string, string> = {};
	if (!header) return cookies;
	for (const part of header.split(";")) {
		const index = part.indexOf("=");
		if (index === -1) continue;
		const key = part.slice(0, index).trim();
		const value = part.slice(index + 1).trim();
		if (!key || key in cookies) continue;
		try {
			cookies[key] = decodeURIComponent(value);
		} catch {
			cookies[key] = value;
		}
	}
	return cookies;
};

export const searchToQuery = (search: URLSearchParams) => {
	const query: NextParams = {};
	for (const [key, value] of search) {
		const existing = query[key];
		if (existing === undefined) query[key] = value;
		else if (Array.isArray(existing)) existing.push(value);
		else query[key] = [existing, value];
	}
	return query;
};

class PayloadTooLargeError extends Error {}

const parseBody = async (req: IncomingMessage, sizeLimit: number) => {
	if (req.method === "GET" || req.method === "HEAD") return undefined;
	const raw = await buffer(req);
	if (raw.length > sizeLimit) throw new PayloadTooLargeError();
	if (raw.length === 0) return undefined;
	const contentType = req.headers["content-type"] ?? "";
	const text = raw.toString("utf8");
	if (contentType.includes("application/json")) {
		try {
			return JSON.parse(text);
		} catch {
			return text;
		}
	}
	if (contentType.includes("application/x-www-form-urlencoded")) {
		return Object.fromEntries(new URLSearchParams(text));
	}
	return text;
};

/** Adds the helpers Next.js puts on API responses (status/json/send/redirect). */
export const enhanceResponse = (res: ServerResponse) => {
	const anyRes = res as any;
	anyRes.status = (code: number) => {
		res.statusCode = code;
		return anyRes;
	};
	anyRes.json = (data: unknown) => {
		if (!res.headersSent && !res.getHeader("content-type")) {
			res.setHeader("content-type", "application/json; charset=utf-8");
		}
		res.end(JSON.stringify(data));
		return anyRes;
	};
	anyRes.send = (data: unknown) => {
		if (typeof data === "string" || Buffer.isBuffer(data)) {
			res.end(data);
		} else if (data === undefined || data === null) {
			res.end();
		} else {
			anyRes.json(data);
		}
		return anyRes;
	};
	anyRes.redirect = (statusOrUrl: number | string, maybeUrl?: string) => {
		const statusCode = typeof statusOrUrl === "number" ? statusOrUrl : 307;
		const location =
			typeof statusOrUrl === "string" ? statusOrUrl : (maybeUrl ?? "/");
		res.writeHead(statusCode, { location });
		res.end();
		return anyRes;
	};
	return anyRes;
};

/** Runs a pages/api handler with the req/res shape Next.js gives it. */
export const runNextApiHandler = async (
	mod: NextApiModule,
	req: IncomingMessage,
	res: ServerResponse,
	params: NextParams,
) => {
	const url = new URL(req.url ?? "/", "http://localhost");
	const anyReq = req as any;
	anyReq.query = { ...searchToQuery(url.searchParams), ...params };
	anyReq.cookies = parseCookies(req.headers.cookie);
	const bodyParser = mod.config?.api?.bodyParser;
	if (bodyParser !== false) {
		const sizeLimit = parseSize(
			typeof bodyParser === "object" ? bodyParser.sizeLimit : undefined,
		);
		try {
			anyReq.body = await parseBody(req, sizeLimit);
		} catch (error) {
			if (error instanceof PayloadTooLargeError) {
				res.writeHead(413, { "content-type": "text/plain" });
				res.end("Body exceeded size limit");
				return;
			}
			throw error;
		}
	}
	await mod.default(anyReq, enhanceResponse(res));
};
