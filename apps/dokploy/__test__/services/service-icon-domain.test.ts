import {
	findDomainIcon,
	lookupIconHost,
} from "@dokploy/server/utils/service-icon/domain";
import {
	MAX_ICON_BYTES,
	MAX_SOURCE_BYTES,
	toIconDataUrl,
} from "@dokploy/server/utils/service-icon/image";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), lookup: vi.fn() }));
vi.mock("node:dns", () => ({ lookup: mocks.lookup }));
vi.mock("undici", async (original) => ({
	...(await original<typeof import("undici")>()),
	fetch: mocks.fetch,
}));

const domain = {
	host: "app.example.com",
	https: true,
	path: "/",
	enabled: true,
	domainType: "application",
} as const;
const svg = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="8"/></svg>';
const expected = toIconDataUrl(Buffer.from(svg));
const urls = () => mocks.fetch.mock.calls.map(([url]) => url.href);
const signal = new AbortController().signal;

beforeEach(() => {
	mocks.fetch
		.mockReset()
		.mockImplementation(async () => new Response(null, { status: 404 }));
	mocks.lookup.mockReset();
});

describe("service domain favicons", () => {
	it("prefers HTTPS, resolves relative links against the service path, and disallows redirects", async () => {
		mocks.fetch
			.mockResolvedValueOnce(
				new Response('<link href="img/icon.svg?v=2" rel="icon">'),
			)
			.mockResolvedValueOnce(new Response(svg));
		expect(expected).toBeTruthy();
		expect(
			await findDomainIcon(
				[
					{ ...domain, https: false },
					{ ...domain, path: "/app" },
				],
				signal,
			),
		).toBe(expected);
		expect(urls()).toEqual([
			"https://app.example.com/app/",
			"https://app.example.com/app/img/icon.svg?v=2",
		]);
		for (const [, options] of mocks.fetch.mock.calls) {
			expect(options).toMatchObject({
				redirect: "error",
				dispatcher: expect.anything(),
				signal: expect.any(AbortSignal),
			});
		}
	});

	it("ignores foreign, credentialed and non-HTTP links and falls back to favicon.ico", async () => {
		mocks.fetch
			.mockResolvedValueOnce(
				new Response(`
				<link rel="icon" href="//other.example.com/icon.png">
				<link rel="icon" href="https://user:pass@app.example.com/icon.png">
				<link rel="icon" href="https://app.example.com:1234/icon.png">
				<link rel="icon" href="blob:https://app.example.com/value">
			`),
			)
			.mockResolvedValueOnce(new Response(svg));
		expect(await findDomainIcon([domain], signal)).toBe(expected);
		expect(urls()).toEqual([
			"https://app.example.com/",
			"https://app.example.com/favicon.ico",
		]);
	});

	it("skips disabled, preview, wildcard, literal IP and malformed domains", async () => {
		const invalid = [
			"*.test.example",
			"127.0.0.1",
			"0x7f.1",
			"[::1]",
			"app.internal",
			"metadata.goog",
			"user@app.example",
			"example.com:8080",
			"foo.example/path",
		];
		expect(
			await findDomainIcon(
				[
					{ ...domain, enabled: false },
					{ ...domain, domainType: "preview" },
					...invalid.map((host) => ({ ...domain, host })),
				],
				signal,
			),
		).toBeNull();
		expect(mocks.fetch).not.toHaveBeenCalled();
	});

	it("limits HTML scans and rejects oversized images, even without a Content-Length", async () => {
		mocks.fetch
			.mockResolvedValueOnce(
				new Response(
					'<link rel="icon" href="/big.svg">' +
						" ".repeat(MAX_SOURCE_BYTES) +
						'<link rel="icon" href="/late.svg">',
				),
			)
			.mockResolvedValueOnce(
				new Response(`<svg>${" ".repeat(MAX_ICON_BYTES)}</svg>`),
			);
		expect(await findDomainIcon([domain], signal)).toBeNull();
		expect(urls()).toEqual([
			"https://app.example.com/",
			"https://app.example.com/big.svg",
			"https://app.example.com/favicon.ico",
		]);
	});

	it("can use a second domain after a failure and caps the total domains tried", async () => {
		const domains = [
			domain,
			{ ...domain, host: "app2.example.com", https: false },
			{ ...domain, host: "app3.example.com", https: false },
		];
		mocks.fetch.mockRejectedValueOnce(new Error("ECONNREFUSED"));
		expect(await findDomainIcon(domains, signal)).toBeUndefined();
		expect(urls()).toHaveLength(4);
		mocks.fetch
			.mockResolvedValueOnce(new Response(null, { status: 503 }))
			.mockResolvedValueOnce(new Response(null, { status: 404 }))
			.mockResolvedValueOnce(new Response(null, { status: 404 }))
			.mockResolvedValueOnce(new Response(svg));
		expect(await findDomainIcon(domains, signal)).toBe(expected);
		expect(urls().at(-1)).toBe("http://app2.example.com/favicon.ico");
	});

	it("distinguishes a service starting up or an aborted lookup from a confirmed miss", async () => {
		expect(await findDomainIcon([domain], AbortSignal.abort())).toBeUndefined();
		expect(mocks.fetch).not.toHaveBeenCalled();
		mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
		expect(await findDomainIcon([domain], signal)).toBeUndefined();
		mocks.fetch.mockResolvedValueOnce(
			new Response("404 page not found\n", { status: 404 }),
		);
		expect(await findDomainIcon([domain], signal)).toBeUndefined();
		expect(await findDomainIcon([domain], signal)).toBeNull();
	});

	it("treats an app's own error page as an answer and still tries its favicon", async () => {
		mocks.fetch.mockResolvedValueOnce(
			new Response("Unauthorized", { status: 401 }),
		);
		expect(await findDomainIcon([domain], signal)).toBeNull();
		mocks.fetch
			.mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
			.mockResolvedValueOnce(new Response(svg));
		expect(await findDomainIcon([domain], signal)).toBe(expected);
	});
});

describe("favicon connections", () => {
	const resolve = (addresses: string[]) => {
		const entries = addresses.map((address) => ({
			address,
			family: address.includes(":") ? 6 : 4,
		}));
		mocks.lookup.mockImplementationOnce((_host, _options, callback) =>
			callback(null, entries),
		);
		return new Promise((resolve, reject) => {
			lookupIconHost(domain.host, { all: true }, (error, answer) =>
				error ? reject(error) : resolve(answer),
			);
		});
	};

	it("passes the checked public addresses to the socket", async () => {
		expect(await resolve(["1.1.1.1", "2606:4700:4700::1111"])).toEqual([
			{ address: "1.1.1.1", family: 4 },
			{ address: "2606:4700:4700::1111", family: 6 },
		]);
		expect(mocks.lookup).toHaveBeenCalledTimes(1);
	});

	it("rejects mixed answers including private, mapped, metadata and reserved addresses", async () => {
		for (const address of [
			"127.0.0.1",
			"10.0.1.1",
			"100.64.0.1",
			"169.254.169.254",
			"192.168.0.1",
			"203.0.113.1",
			"224.0.0.2",
			"::1",
			"fc00::1",
			"::ffff:7f00:1",
			"64:ff9b::7f00:1",
			"2001:db8::1",
			"2002:7f00:1::",
		]) {
			await expect(resolve(["1.1.1.1", address]), address).rejects.toThrow(
				"public service domain",
			);
		}
	});
});
