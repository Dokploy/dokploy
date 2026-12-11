import type { IncomingMessage } from "node:http";
import { validateRequest } from "@dokploy/server/lib/auth";
import { describe, expect, it, vi } from "vitest";

const refreshedCookie =
	"better-auth.session_token=new; Max-Age=259200; Path=/; HttpOnly";

const cookieRequest = () =>
	({
		headers: { cookie: "better-auth.session_token=old" },
	}) as unknown as IncomingMessage;

// lib/auth keeps the better-auth instance it calls on globalThis.
const mockGetSession = (setCookies: string[]) => {
	const { api } = (
		globalThis as unknown as {
			betterAuthInstance: {
				api: { getSession: (options: unknown) => Promise<unknown> };
			};
		}
	).betterAuthInstance;
	const headers = new Headers();
	for (const cookie of setCookies) headers.append("set-cookie", cookie);
	return vi
		.spyOn(api, "getSession")
		.mockResolvedValue({ headers, response: null });
};

describe("validateRequest session refresh", () => {
	it("refreshes and hands the new cookie to the caller that can send it", async () => {
		const getSession = mockGetSession([refreshedCookie]);
		const sendSessionCookies = vi.fn();

		await validateRequest(cookieRequest(), sendSessionCookies);

		expect(getSession).toHaveBeenCalledWith(
			expect.objectContaining({
				query: { disableRefresh: false },
				returnHeaders: true,
			}),
		);
		expect(sendSessionCookies).toHaveBeenCalledWith([refreshedCookie]);
	});

	it("does not call the sender when there is no cookie to send", async () => {
		mockGetSession([]);
		const sendSessionCookies = vi.fn();

		await validateRequest(cookieRequest(), sendSessionCookies);

		expect(sendSessionCookies).not.toHaveBeenCalled();
	});

	it("does not refresh when the caller cannot send cookies", async () => {
		const getSession = mockGetSession([]);

		await validateRequest(cookieRequest());

		expect(getSession).toHaveBeenCalledWith(
			expect.objectContaining({ query: { disableRefresh: true } }),
		);
	});
});
