import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetch = vi.fn();
global.fetch = mockFetch as typeof fetch;

import { arvancloudClient } from "@dokploy/server/utils/dns/arvancloud";

const reply = (body: unknown, status = 200) =>
	mockFetch.mockResolvedValueOnce({
		ok: status < 400,
		status,
		json: async () => body,
	});

const page = (data: unknown[], last_page = 1) =>
	reply({ data, meta: { last_page } });

const request = (index: number) => {
	const [url, init] = mockFetch.mock.calls[index] as [string, RequestInit];
	return {
		method: init.method,
		path: url.replace("https://napi.arvancloud.ir/cdn/4.0/domains", ""),
		body: init.body && JSON.parse(init.body as string),
	};
};

const config = { providerType: "arvancloud" as const, apiToken: "token" };
const zoneId = "example.com";
const www = {
	id: "1",
	type: "a",
	name: "www",
	value: [{ ip: "1.1.1.1", port: null, weight: 5, country: "" }],
	ttl: 120,
	cloud: true,
	upstream_https: "default",
	ip_filter_mode: { count: "single", order: "none", geo_filter: "none" },
};
const record = {
	type: "A" as const,
	name: "www.example.com",
	content: "1.1.1.1\n2.2.2.2",
};

beforeEach(() => {
	mockFetch.mockReset();
});

describe("arvancloudClient", () => {
	it("lists domains across pages", async () => {
		page([{ name: "a.com" }], 2);
		page([{ name: "b.com" }], 2);

		expect(await arvancloudClient.listZones(config)).toEqual([
			{ id: "a.com", name: "a.com" },
			{ id: "b.com", name: "b.com" },
		]);
		expect(request(1).path).toBe("?per_page=100&page=2");
	});

	it("lists records with full names", async () => {
		page([
			www,
			{ id: "2", type: "ns", name: "@", value: { host: "z.ns.arvancdn.com." } },
			{ id: "3", type: "txt", name: "@", value: { text: "v=spf1 -all" } },
			{ id: "4", type: "mx", name: "@", value: { host: "mail", priority: 5 } },
			{
				id: "5",
				type: "caa",
				name: "@",
				value: { tag: "issue", value: "a.b" },
			},
		]);

		const records = await arvancloudClient.listRecords(config, zoneId);

		expect(
			records.map(({ type, name, content }) => [type, name, content]),
		).toEqual([
			["A", "www.example.com", "1.1.1.1"],
			["NS", "example.com", "z.ns.arvancdn.com."],
			["TXT", "example.com", "v=spf1 -all"],
			["MX", "example.com", "5 mail"],
			["CAA", "example.com", '0 issue "a.b"'],
		]);
	});

	it.each([
		["A", "1.1.1.1\n2.2.2.2", [{ ip: "1.1.1.1" }, { ip: "2.2.2.2" }]],
		["CNAME", "app.example.com", { host: "app.example.com" }],
		["MX", "5 mail.example.com", { priority: 5, host: "mail.example.com" }],
		["TXT", "v=spf1 -all", { text: "v=spf1 -all" }],
		[
			"SRV",
			"1 10 5269 talk.example.com",
			{ priority: 1, weight: 10, port: 5269, target: "talk.example.com" },
		],
		["CAA", '0 issue "a.b"', { tag: "issue", value: "a.b" }],
	] as const)("creates %s records", async (type, content, value) => {
		page([]);
		reply({ data: { id: "9" } }, 201);

		const result = await arvancloudClient.upsertRecord(config, {
			zoneId,
			type,
			name: "x.example.com",
			content,
		});

		expect(result).toEqual({ id: "9" });
		expect(request(1)).toEqual({
			method: "POST",
			path: "/example.com/dns-records",
			body: { type: type.toLowerCase(), name: "x", value, ttl: 120 },
		});
	});

	it("keeps the CDN settings when a record is updated", async () => {
		page([www]);
		reply({ data: www });

		await arvancloudClient.updateRecord(config, zoneId, "1", record);

		expect(request(1)).toEqual({
			method: "PUT",
			path: "/example.com/dns-records/1",
			body: {
				type: "a",
				name: "www",
				value: [www.value[0], { ip: "2.2.2.2" }],
				ttl: 120,
				cloud: true,
				upstream_https: "default",
				ip_filter_mode: www.ip_filter_mode,
			},
		});
	});

	it("surfaces the API error", async () => {
		reply({ message: "Unauthenticated." }, 401);

		await expect(arvancloudClient.testConnection(config)).rejects.toThrow(
			"ArvanCloud: Unauthenticated.",
		);
	});
});
