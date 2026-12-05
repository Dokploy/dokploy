import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetch = vi.fn();
global.fetch = mockFetch as typeof fetch;

import { getDnsClient } from "@dokploy/server/utils/dns";
import { hostingerClient } from "@dokploy/server/utils/dns/hostinger";

const jsonResponse = (body: unknown, ok = true, status = 200) =>
	({
		ok,
		status,
		json: async () => body,
	}) as Response;

const config = {
	providerType: "hostinger" as const,
	apiToken: "ht-test-token",
};

beforeEach(() => {
	mockFetch.mockReset();
});

describe("getDnsClient('hostinger')", () => {
	it("resolves to the Hostinger client", () => {
		expect(getDnsClient("hostinger")).toBe(hostingerClient);
	});
});

describe("hostingerClient.listZones", () => {
	it("lists only active domains with a non-null name", async () => {
		mockFetch.mockResolvedValue(
			jsonResponse([
				{
					id: 1,
					domain: "active.example.com",
					status: "active",
					type: "domain",
				},
				{
					id: 2,
					domain: "pending.example.com",
					status: "pending_setup",
					type: "domain",
				},
				{ id: 3, domain: null, status: "active", type: "free_domain" },
				{
					id: 4,
					domain: "expired.example.com",
					status: "expired",
					type: "domain",
				},
			]),
		);

		const zones = await hostingerClient.listZones(config);

		expect(zones).toEqual([
			{ id: "active.example.com", name: "active.example.com" },
		]);
		const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
		expect(url).toBe(
			"https://developers.hostinger.com/api/domains/v1/portfolio",
		);
		expect(init.headers).toMatchObject({
			Authorization: "Bearer ht-test-token",
		});
	});

	it("dedupes the same active domain returned more than once", async () => {
		mockFetch.mockResolvedValue(
			jsonResponse([
				{ id: 1, domain: "example.com", status: "active", type: "domain" },
				{
					id: 2,
					domain: "Example.com",
					status: "active",
					type: "domain_transfer",
				},
				{ id: 3, domain: "other.com", status: "active", type: "domain" },
			]),
		);

		const zones = await hostingerClient.listZones(config);

		expect(zones).toEqual([
			{ id: "example.com", name: "example.com" },
			{ id: "other.com", name: "other.com" },
		]);
	});
});

describe("hostingerClient.listRecords", () => {
	it("joins multi-value sets, uses synthetic ids, and expands relative names", async () => {
		mockFetch.mockResolvedValue(
			jsonResponse([
				{
					name: "@",
					type: "A",
					ttl: 14400,
					records: [
						{ content: "1.2.3.4", is_disabled: false },
						{ content: "5.6.7.8", is_disabled: false },
					],
				},
				{
					name: "www",
					type: "CNAME",
					ttl: 3600,
					records: [{ content: "example.com.", is_disabled: false }],
				},
				{
					name: "@",
					type: "MX",
					ttl: 14400,
					records: [{ content: "10 mail.example.com.", is_disabled: false }],
				},
			]),
		);

		const records = await hostingerClient.listRecords(config, "example.com");

		expect(records).toEqual([
			{
				id: "A:example.com",
				type: "A",
				name: "example.com",
				content: "1.2.3.4\n5.6.7.8",
				ttl: 14400,
			},
			{
				id: "CNAME:www.example.com",
				type: "CNAME",
				name: "www.example.com",
				content: "example.com",
				ttl: 3600,
			},
			{
				id: "MX:example.com",
				type: "MX",
				name: "example.com",
				content: "10 mail.example.com",
				ttl: 14400,
			},
		]);
	});

	it("keeps trailing dots on TXT values while stripping them from CNAME targets", async () => {
		mockFetch.mockResolvedValue(
			jsonResponse([
				{
					name: "@",
					type: "TXT",
					ttl: 14400,
					records: [{ content: "ends-with-dot.", is_disabled: false }],
				},
				{
					name: "www",
					type: "CNAME",
					ttl: 14400,
					records: [{ content: "cdn.example.net.", is_disabled: false }],
				},
			]),
		);

		const records = await hostingerClient.listRecords(config, "example.com");
		expect(records).toEqual([
			{
				id: "TXT:example.com",
				type: "TXT",
				name: "example.com",
				content: "ends-with-dot.",
				ttl: 14400,
			},
			{
				id: "CNAME:www.example.com",
				type: "CNAME",
				name: "www.example.com",
				content: "cdn.example.net",
				ttl: 14400,
			},
		]);
	});

	it("omits ALIAS, SOA, NS, and disabled contents", async () => {
		mockFetch.mockResolvedValue(
			jsonResponse([
				{
					name: "@",
					type: "ALIAS",
					ttl: 14400,
					records: [{ content: "lb.example.net.", is_disabled: false }],
				},
				{
					name: "@",
					type: "SOA",
					ttl: 14400,
					records: [{ content: "ns1.example.com.", is_disabled: false }],
				},
				{
					name: "@",
					type: "NS",
					ttl: 14400,
					records: [{ content: "ns1.hostinger.com.", is_disabled: false }],
				},
				{
					name: "www",
					type: "A",
					ttl: 14400,
					records: [
						{ content: "1.1.1.1", is_disabled: true },
						{ content: "2.2.2.2", is_disabled: false },
					],
				},
			]),
		);

		const records = await hostingerClient.listRecords(config, "example.com");

		expect(records).toEqual([
			{
				id: "A:www.example.com",
				type: "A",
				name: "www.example.com",
				content: "2.2.2.2",
				ttl: 14400,
			},
		]);
	});
});

describe("hostingerClient.upsertRecord", () => {
	it("appends with overwrite:false and relative names for apex and subdomain", async () => {
		mockFetch.mockResolvedValue(jsonResponse({ message: "Request accepted" }));

		const apex = await hostingerClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "A",
			name: "example.com",
			content: "1.2.3.4\n5.6.7.8",
			ttl: 14400,
		});
		expect(apex).toEqual({ id: "A:example.com" });
		expect(mockFetch).toHaveBeenCalledTimes(1);

		let [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
		expect(init.method).toBe("PUT");
		expect(JSON.parse(init.body as string)).toEqual({
			overwrite: false,
			zone: [
				{
					name: "@",
					type: "A",
					ttl: 14400,
					records: [{ content: "1.2.3.4" }, { content: "5.6.7.8" }],
				},
			],
		});

		mockFetch.mockClear();
		mockFetch.mockResolvedValue(jsonResponse({ message: "Request accepted" }));

		const sub = await hostingerClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "A",
			name: "app.example.com",
			content: "9.9.9.9",
		});
		expect(sub).toEqual({ id: "A:app.example.com" });

		[, init] = mockFetch.mock.calls[0] as [string, RequestInit];
		expect(JSON.parse(init.body as string)).toEqual({
			overwrite: false,
			zone: [
				{
					name: "app",
					type: "A",
					ttl: 14400,
					records: [{ content: "9.9.9.9" }],
				},
			],
		});
	});

	it("sends only the new value so concurrent appends and disabled values survive", async () => {
		mockFetch.mockResolvedValue(jsonResponse({ message: "Request accepted" }));

		await hostingerClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "A",
			name: "www.example.com",
			content: "3.3.3.3",
		});
		await hostingerClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "A",
			name: "www.example.com",
			content: "4.4.4.4",
		});

		expect(mockFetch).toHaveBeenCalledTimes(2);
		for (const [index, content] of [
			[0, "3.3.3.3"],
			[1, "4.4.4.4"],
		] as const) {
			const [, init] = mockFetch.mock.calls[index] as [string, RequestInit];
			expect(JSON.parse(init.body as string)).toEqual({
				overwrite: false,
				zone: [
					{
						name: "www",
						type: "A",
						ttl: 14400,
						records: [{ content }],
					},
				],
			});
		}
	});

	it("accepts @ and trailing-dot FQDNs as apex", async () => {
		mockFetch.mockResolvedValue(jsonResponse({ message: "Request accepted" }));

		await hostingerClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "TXT",
			name: "@",
			content: "v=spf1 ~all",
		});

		let [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
		expect(JSON.parse(init.body as string).zone[0].name).toBe("@");

		mockFetch.mockClear();
		mockFetch.mockResolvedValue(jsonResponse({ message: "Request accepted" }));

		await hostingerClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "TXT",
			name: "example.com.",
			content: "v=spf1 ~all",
		});

		[, init] = mockFetch.mock.calls[0] as [string, RequestInit];
		expect(JSON.parse(init.body as string).zone[0].name).toBe("@");
	});

	it("preserves a trailing dot on TXT content", async () => {
		mockFetch.mockResolvedValue(jsonResponse({ message: "Request accepted" }));

		await hostingerClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "TXT",
			name: "example.com",
			content: "ends-with-dot.",
		});

		const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
		expect(JSON.parse(init.body as string).zone[0].records).toEqual([
			{ content: "ends-with-dot." },
		]);
	});

	it("rejects unsupported types without calling Hostinger", async () => {
		await expect(
			hostingerClient.upsertRecord(config, {
				zoneId: "example.com",
				type: "PTR",
				name: "1",
				content: "host.example.com",
			}),
		).rejects.toThrow(/Hostinger: PTR records are not supported/);
		expect(mockFetch).not.toHaveBeenCalled();
	});

	it("sends MX priority inside content in zone-file form", async () => {
		mockFetch.mockResolvedValue(jsonResponse({ message: "Request accepted" }));

		await hostingerClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "MX",
			name: "example.com",
			content: "10 mail.example.com",
		});

		const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
		expect(JSON.parse(init.body as string).zone[0]).toEqual({
			name: "@",
			type: "MX",
			ttl: 14400,
			records: [{ content: "10 mail.example.com" }],
		});
	});
});

describe("hostingerClient.updateRecord", () => {
	it("only overwrites when name/type identity did not change", async () => {
		mockFetch
			.mockResolvedValueOnce(jsonResponse([]))
			.mockResolvedValueOnce(jsonResponse({ message: "Request accepted" }));

		const result = await hostingerClient.updateRecord(
			config,
			"example.com",
			"A:app.example.com",
			{
				type: "A",
				name: "app.example.com",
				content: "9.9.9.9",
			},
		);

		expect(result).toEqual({ id: "A:app.example.com" });
		expect(mockFetch).toHaveBeenCalledTimes(2);
		const [url, init] = mockFetch.mock.calls[1] as [string, RequestInit];
		expect(url).toContain("/api/dns/v1/zones/example.com");
		expect(init.method).toBe("PUT");
		expect(JSON.parse(init.body as string).overwrite).toBe(true);
	});

	it("treats editing www.example.com to the relative name www as the same record", async () => {
		mockFetch
			.mockResolvedValueOnce(jsonResponse([]))
			.mockResolvedValueOnce(jsonResponse({ message: "Request accepted" }));

		const result = await hostingerClient.updateRecord(
			config,
			"example.com",
			"A:www.example.com",
			{
				type: "A",
				name: "www",
				content: "9.9.9.9",
			},
		);

		expect(result).toEqual({ id: "A:www.example.com" });
		expect(mockFetch).toHaveBeenCalledTimes(2);
		const [, putInit] = mockFetch.mock.calls[1] as [string, RequestInit];
		expect(putInit.method).toBe("PUT");
		expect(JSON.parse(putInit.body as string)).toEqual({
			overwrite: true,
			zone: [
				{
					name: "www",
					type: "A",
					ttl: 14400,
					records: [{ content: "9.9.9.9" }],
				},
			],
		});
	});

	it("blocks edits to a set that has disabled values", async () => {
		mockFetch.mockResolvedValueOnce(
			jsonResponse([
				{
					name: "app",
					type: "A",
					ttl: 14400,
					records: [
						{ content: "1.1.1.1", is_disabled: true },
						{ content: "2.2.2.2", is_disabled: false },
					],
				},
			]),
		);

		await expect(
			hostingerClient.updateRecord(config, "example.com", "A:app.example.com", {
				type: "A",
				name: "app.example.com",
				content: "9.9.9.9",
			}),
		).rejects.toThrow(/disabled values/);
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});

	it("blocks a rename onto a set that has disabled values", async () => {
		mockFetch.mockResolvedValueOnce(
			jsonResponse([
				{
					name: "new",
					type: "A",
					ttl: 14400,
					records: [{ content: "5.5.5.5", is_disabled: true }],
				},
			]),
		);

		await expect(
			hostingerClient.updateRecord(config, "example.com", "A:old.example.com", {
				type: "A",
				name: "new.example.com",
				content: "1.1.1.1",
			}),
		).rejects.toThrow(/disabled values/);
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});

	it("rejects a rename onto an existing destination set", async () => {
		mockFetch.mockResolvedValueOnce(
			jsonResponse([
				{
					name: "new",
					type: "A",
					ttl: 14400,
					records: [{ content: "9.9.9.9", is_disabled: false }],
				},
			]),
		);

		await expect(
			hostingerClient.updateRecord(config, "example.com", "A:old.example.com", {
				type: "A",
				name: "new.example.com",
				content: "1.1.1.1",
			}),
		).rejects.toThrow(/already exists/);
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});

	it("PUTs the new set before deleting the old one on rename", async () => {
		mockFetch
			.mockResolvedValueOnce(jsonResponse([]))
			.mockResolvedValueOnce(jsonResponse({ message: "Request accepted" }))
			.mockResolvedValueOnce(jsonResponse({ message: "Request accepted" }));

		const result = await hostingerClient.updateRecord(
			config,
			"example.com",
			"A:old.example.com",
			{
				type: "A",
				name: "new.example.com",
				content: "1.1.1.1",
			},
		);

		expect(result).toEqual({ id: "A:new.example.com" });
		expect(mockFetch).toHaveBeenCalledTimes(3);

		const [, putInit] = mockFetch.mock.calls[1] as [string, RequestInit];
		expect(putInit.method).toBe("PUT");
		expect(JSON.parse(putInit.body as string)).toEqual({
			overwrite: true,
			zone: [
				{
					name: "new",
					type: "A",
					ttl: 14400,
					records: [{ content: "1.1.1.1" }],
				},
			],
		});

		const [, deleteInit] = mockFetch.mock.calls[2] as [string, RequestInit];
		expect(deleteInit.method).toBe("DELETE");
		expect(JSON.parse(deleteInit.body as string)).toEqual({
			filters: [{ name: "old", type: "A" }],
		});
	});

	it("deletes the old A set before creating a CNAME at the same name", async () => {
		mockFetch
			.mockResolvedValueOnce(
				jsonResponse([
					{
						name: "www",
						type: "A",
						ttl: 3600,
						records: [{ content: "1.1.1.1", is_disabled: false }],
					},
				]),
			)
			.mockResolvedValueOnce(jsonResponse({ message: "Request accepted" }))
			.mockResolvedValueOnce(jsonResponse({ message: "Request accepted" }));

		await hostingerClient.updateRecord(
			config,
			"example.com",
			"A:www.example.com",
			{
				type: "CNAME",
				name: "www.example.com",
				content: "cdn.example.net",
			},
		);

		expect(mockFetch).toHaveBeenCalledTimes(3);
		const [, deleteInit] = mockFetch.mock.calls[1] as [string, RequestInit];
		expect(deleteInit.method).toBe("DELETE");
		expect(JSON.parse(deleteInit.body as string)).toEqual({
			filters: [{ name: "www", type: "A" }],
		});

		const [, putInit] = mockFetch.mock.calls[2] as [string, RequestInit];
		expect(putInit.method).toBe("PUT");
		expect(JSON.parse(putInit.body as string).zone[0]).toMatchObject({
			name: "www",
			type: "CNAME",
			records: [{ content: "cdn.example.net" }],
		});
	});

	it("restores the old set when creating the CNAME replacement fails", async () => {
		mockFetch
			.mockResolvedValueOnce(
				jsonResponse([
					{
						name: "www",
						type: "A",
						ttl: 3600,
						records: [{ content: "1.1.1.1", is_disabled: false }],
					},
				]),
			)
			.mockResolvedValueOnce(jsonResponse({ message: "Request accepted" }))
			.mockResolvedValueOnce(
				jsonResponse({ message: "CNAME conflict" }, false, 422),
			)
			.mockResolvedValueOnce(jsonResponse({ message: "Request accepted" }));

		await expect(
			hostingerClient.updateRecord(config, "example.com", "A:www.example.com", {
				type: "CNAME",
				name: "www.example.com",
				content: "cdn.example.net",
			}),
		).rejects.toThrow(/CNAME conflict/);

		expect(mockFetch).toHaveBeenCalledTimes(4);
		const [, restoreInit] = mockFetch.mock.calls[3] as [string, RequestInit];
		expect(restoreInit.method).toBe("PUT");
		expect(JSON.parse(restoreInit.body as string)).toEqual({
			overwrite: true,
			zone: [
				{
					name: "www",
					type: "A",
					ttl: 3600,
					records: [{ content: "1.1.1.1" }],
				},
			],
		});
	});

	it("reports manual recovery when the replacement and the restore both fail", async () => {
		mockFetch
			.mockResolvedValueOnce(
				jsonResponse([
					{
						name: "www",
						type: "A",
						ttl: 3600,
						records: [{ content: "1.1.1.1", is_disabled: false }],
					},
				]),
			)
			.mockResolvedValueOnce(jsonResponse({ message: "Request accepted" }))
			.mockResolvedValueOnce(
				jsonResponse({ message: "CNAME conflict" }, false, 422),
			)
			.mockResolvedValueOnce(jsonResponse({ message: "Down" }, false, 500));

		await expect(
			hostingerClient.updateRecord(config, "example.com", "A:www.example.com", {
				type: "CNAME",
				name: "www.example.com",
				content: "cdn.example.net",
			}),
		).rejects.toThrow(/could not restore the original A record/);
	});
});

describe("hostingerClient.deleteRecord", () => {
	it("deletes by relative name and type from the synthetic id", async () => {
		mockFetch.mockResolvedValue(jsonResponse({ message: "Request accepted" }));

		await hostingerClient.deleteRecord(
			config,
			"example.com",
			"A:app.example.com",
		);

		const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
		expect(url).toBe(
			"https://developers.hostinger.com/api/dns/v1/zones/example.com",
		);
		expect(init.method).toBe("DELETE");
		expect(JSON.parse(init.body as string)).toEqual({
			filters: [{ name: "app", type: "A" }],
		});
	});

	it("rejects an invalid synthetic id", async () => {
		await expect(
			hostingerClient.deleteRecord(config, "example.com", "not-valid"),
		).rejects.toThrow("Invalid Hostinger record id");
	});
});

describe("hostingerClient.testConnection", () => {
	it("succeeds when the portfolio call works", async () => {
		mockFetch.mockResolvedValue(jsonResponse([]));
		await expect(
			hostingerClient.testConnection(config),
		).resolves.toBeUndefined();
	});

	it("surfaces Hostinger's error message on an invalid token", async () => {
		mockFetch.mockResolvedValue(
			jsonResponse({ message: "Unauthenticated." }, false, 401),
		);
		await expect(hostingerClient.testConnection(config)).rejects.toThrow(
			/Hostinger:.*Unauthenticated/,
		);
	});
});

describe("hostingerClient auth header", () => {
	it("sends the bearer token on every request", async () => {
		mockFetch.mockResolvedValue(jsonResponse([]));
		await hostingerClient.testConnection({
			providerType: "hostinger",
			apiToken: "secret-token",
		});
		const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
		expect(init.headers).toMatchObject({
			Authorization: "Bearer secret-token",
		});
	});
});
