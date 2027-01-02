import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { vi } from "vitest";

export interface RequestDescriptor {
	method?: string;
	url?: string;
	headers?: Record<string, string>;
	body?: unknown;
}

export const createNodeRequest = ({
	method = "POST",
	url = "/",
	headers = {},
	body,
}: RequestDescriptor) => {
	const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
	return Object.assign(Readable.from(chunks), {
		method,
		url,
		headers: { "content-type": "application/json", ...headers },
	}) as unknown as IncomingMessage;
};

/** A ServerResponse whose writeHead/end are recorded as status()/json() calls. */
export const createNodeResponse = () => {
	const res = {
		status: vi.fn(),
		json: vi.fn(),
		statusCode: 0,
		body: undefined as unknown,
		redirectedTo: undefined as string | undefined,
		setHeader: vi.fn(),
		writeHead(code: number, headers?: Record<string, string>) {
			res.statusCode = code;
			res.status(code);
			if (headers?.location) res.redirectedTo = headers.location;
			return res;
		},
		end(data?: string) {
			if (data === undefined) return res;
			try {
				res.body = JSON.parse(data);
			} catch {
				res.body = data;
			}
			res.json(res.body);
			return res;
		},
	};
	return res as typeof res & ServerResponse;
};
