import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { sendSessionCookies } from "@/server/utils/session-cookies";

const sessionCookie = "better-auth.session_token=abc; Path=/; HttpOnly";

const send = (forwardedProto?: string) => {
	const appendHeader = vi.fn();
	const req = {
		headers: { "x-forwarded-proto": forwardedProto },
	} as unknown as IncomingMessage;
	const res = { appendHeader } as unknown as ServerResponse;
	sendSessionCookies(req, res)([sessionCookie]);
	return appendHeader;
};

describe("sendSessionCookies", () => {
	it("adds Secure when the request came over HTTPS", () => {
		expect(send("https")).toHaveBeenCalledWith("Set-Cookie", [
			`${sessionCookie}; Secure`,
		]);
	});

	it("leaves the cookie unchanged over plain HTTP", () => {
		expect(send("http")).toHaveBeenCalledWith("Set-Cookie", [sessionCookie]);
		expect(send()).toHaveBeenCalledWith("Set-Cookie", [sessionCookie]);
	});
});
