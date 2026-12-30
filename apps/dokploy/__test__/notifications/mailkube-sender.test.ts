import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const connection = {
	apiKey: "mk_test",
	fromAddress: "Dokploy <dokploy@example.com>",
	toAddresses: ["ops@example.com", "dev@example.com"],
};

const reply = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});

const accepted = () =>
	reply(200, { id: "em_test", message_id: "<test@msg.example.com>" });

const refused = (status: number, name: string, message: string) =>
	reply(status, { name, message, statusCode: status });

const fetchMock = vi.fn();

const { sendMailkubeNotification } = await import(
	"@dokploy/server/utils/notifications/utils"
);

const send = (apiKey = connection.apiKey) =>
	sendMailkubeNotification(
		{ ...connection, apiKey },
		"Build failed",
		"<p>Hi</p>",
	);

beforeEach(() => {
	fetchMock.mockReset();
	fetchMock.mockImplementation(async () => accepted());
	vi.stubGlobal("fetch", fetchMock);
	vi.spyOn(console, "log").mockImplementation(() => {});
	process.env.RELEASE_TAG = "v0.0.0-test";
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("sendMailkubeNotification", () => {
	it("posts one message to the Mailkube API with the connection's fields", async () => {
		await send();

		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		const headers = init.headers as Record<string, string>;
		expect(url).toBe("https://api.mailkube.com/mta/v1/emails");
		expect(init.method).toBe("POST");
		expect(headers.Authorization).toBe("Bearer mk_test");
		expect(headers["User-Agent"]).toMatch(/^mailkube-node\//);
		expect(headers["User-Agent"]).toMatch(/ dokploy\/v0\.0\.0-test$/);
		expect(JSON.parse(init.body as string)).toEqual({
			from: connection.fromAddress,
			to: connection.toAddresses,
			subject: "Build failed",
			html: "<p>Hi</p>",
		});
	});

	it("identifies the integration as dokploy/latest without a release tag", async () => {
		delete process.env.RELEASE_TAG;

		await send();

		const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		const headers = init.headers as Record<string, string>;
		expect(headers["User-Agent"]).toMatch(/ dokploy\/latest$/);
	});

	it.each([
		[403, "invalid_api_key", "Invalid API key"],
		[
			422,
			"from_domain_not_allowed",
			"The from address is not on the key's domain",
		],
		[429, "rate_limit_exceeded", "Too many requests"],
	])(
		"rejects with Mailkube's message on a %i",
		async (status, name, message) => {
			fetchMock.mockImplementation(async () => refused(status, name, message));

			await expect(send()).rejects.toThrow(
				`Failed to send Mailkube notification ${message}`,
			);
		},
	);

	it("rejects with the message of a connection failure", async () => {
		fetchMock.mockRejectedValue(new Error("getaddrinfo ENOTFOUND"));

		await expect(send()).rejects.toThrow(
			"Failed to send Mailkube notification getaddrinfo ENOTFOUND",
		);
	});

	it("puts a rejection that is not an Error into the message", async () => {
		fetchMock.mockRejectedValue("boom");

		await expect(send()).rejects.toThrow(
			"Failed to send Mailkube notification boom",
		);
	});

	it("rejects without a request when the API key is empty", async () => {
		await expect(send("")).rejects.toThrow(
			"Failed to send Mailkube notification No API key provided",
		);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
