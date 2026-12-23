import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetch = vi.fn();
global.fetch = mockFetch as typeof fetch;

import { infomaniakClient } from "@dokploy/server/utils/dns/infomaniak";

const jsonResponse = (body: unknown, ok = true, status = 200) =>
	({
		ok,
		status,
		json: async () => body,
	}) as Response;

const ikSuccess = (data: unknown) => jsonResponse({ result: "success", data });

const ikPage = (data: unknown, page: number, pages: number) =>
	jsonResponse({ result: "success", data, page, pages });

const ikError = (description: string, status = 400) =>
	jsonResponse(
		{ result: "error", error: { code: "not_authorized", description } },
		false,
		status,
	);

const config = {
	providerType: "infomaniak" as const,
	apiToken: "ik_test_token",
};

const lastCall = () =>
	mockFetch.mock.calls.at(-1) as [string, RequestInit & { method?: string }];

const lastBody = () => JSON.parse(lastCall()[1].body as string);

beforeEach(() => {
	mockFetch.mockReset();
});

describe("infomaniakClient.listZones", () => {
	it("exposes each domain product as a zone keyed by its name", async () => {
		mockFetch.mockResolvedValue(
			ikPage(
				[
					{ id: 1, customer_name: "example.com" },
					{ id: 2, customer_name: "example.ch" },
				],
				1,
				1,
			),
		);

		const zones = await infomaniakClient.listZones(config);

		expect(zones).toEqual([
			{ id: "example.com", name: "example.com" },
			{ id: "example.ch", name: "example.ch" },
		]);
		const [url, init] = lastCall();
		// The documented endpoint is the plural one; the singular is legacy and
		// returns no pagination metadata at all.
		expect(url).toContain("/1/products?service_name=domain");
		expect(url).toContain("page=1");
		expect(init.headers).toMatchObject({
			Authorization: "Bearer ik_test_token",
		});
	});

	it("walks every page so accounts with many domains keep all their zones", async () => {
		mockFetch
			.mockResolvedValueOnce(ikPage([{ id: 1, customer_name: "a.com" }], 1, 3))
			.mockResolvedValueOnce(ikPage([{ id: 2, customer_name: "b.com" }], 2, 3))
			.mockResolvedValueOnce(ikPage([{ id: 3, customer_name: "c.com" }], 3, 3));

		const zones = await infomaniakClient.listZones(config);

		expect(zones.map((zone) => zone.name)).toEqual(["a.com", "b.com", "c.com"]);
		expect(mockFetch).toHaveBeenCalledTimes(3);
		expect((mockFetch.mock.calls[2] as [string])[0]).toContain("page=3");
	});

	it("stops after a single page when the response has no pagination", async () => {
		mockFetch.mockResolvedValue(ikSuccess([{ id: 1, customer_name: "a.com" }]));

		const zones = await infomaniakClient.listZones(config);

		expect(zones).toEqual([{ id: "a.com", name: "a.com" }]);
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});

	it("propagates the API error description", async () => {
		mockFetch.mockResolvedValue(ikError("Authorization required", 401));

		await expect(infomaniakClient.listZones(config)).rejects.toThrow(
			"Authorization required",
		);
	});
});

describe("infomaniakClient.listRecords", () => {
	it("rebuilds the fqdn from the relative source", async () => {
		mockFetch.mockResolvedValue(
			ikSuccess([
				{ id: 10, type: "A", source: "app", target: "1.2.3.4", ttl: 300 },
				{ id: 11, type: "A", source: "", target: "5.6.7.8", ttl: 600 },
			]),
		);

		const records = await infomaniakClient.listRecords(config, "example.com");

		expect(records).toEqual([
			{
				id: "10",
				type: "A",
				name: "app.example.com",
				content: "1.2.3.4",
				ttl: 300,
			},
			{
				id: "11",
				type: "A",
				name: "example.com",
				content: "5.6.7.8",
				ttl: 600,
			},
		]);
		expect(lastCall()[0]).toBe(
			"https://api.infomaniak.com/2/zones/example.com/records?with=records_description",
		);
	});

	it.each([".", "", "@"])("treats a %s source as the apex", async (source) => {
		mockFetch.mockResolvedValue(
			ikSuccess([{ id: 12, type: "A", source, target: "1.2.3.4", ttl: 300 }]),
		);

		const records = await infomaniakClient.listRecords(config, "example.com");

		expect(records[0]?.name).toBe("example.com");
	});

	it("unquotes TXT targets", async () => {
		mockFetch.mockResolvedValue(
			ikSuccess([
				{
					id: 13,
					type: "TXT",
					source: "_acme-challenge",
					target: '"token-value"',
					ttl: 300,
				},
			]),
		);

		const records = await infomaniakClient.listRecords(config, "example.com");

		expect(records[0]?.content).toBe("token-value");
	});

	it("leaves a CAA target untouched", async () => {
		mockFetch.mockResolvedValue(
			ikSuccess([
				{
					id: 14,
					type: "CAA",
					source: "",
					target: '0 issue "letsencrypt.org"',
					ttl: 300,
				},
			]),
		);

		const records = await infomaniakClient.listRecords(config, "example.com");

		expect(records[0]?.content).toBe('0 issue "letsencrypt.org"');
	});
});

describe("infomaniakClient.upsertRecord", () => {
	it("creates the record when no matching source and type exists", async () => {
		mockFetch
			.mockResolvedValueOnce(ikSuccess([]))
			.mockResolvedValueOnce(ikSuccess({ id: 42 }));

		const result = await infomaniakClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "A",
			name: "app.example.com",
			content: "1.2.3.4",
			ttl: 600,
		});

		expect(result).toEqual({ id: "42" });
		const [url, init] = lastCall();
		expect(url).toBe("https://api.infomaniak.com/2/zones/example.com/records");
		expect(init.method).toBe("POST");
		expect(lastBody()).toEqual({
			type: "A",
			source: "app",
			target: "1.2.3.4",
			ttl: 600,
		});
	});

	it("updates the existing record when content matches", async () => {
		mockFetch
			.mockResolvedValueOnce(
				ikSuccess([
					{ id: 7, type: "A", source: "app", target: "1.2.3.4", ttl: 300 },
				]),
			)
			.mockResolvedValueOnce(ikSuccess({ id: 7 }));

		const result = await infomaniakClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "A",
			name: "app.example.com",
			content: "1.2.3.4",
		});

		expect(result).toEqual({ id: "7" });
		const [url, init] = lastCall();
		expect(url).toBe(
			"https://api.infomaniak.com/2/zones/example.com/records/7",
		);
		expect(init.method).toBe("PUT");
		expect(lastBody().ttl).toBe(300);
	});

	it("creates a new record when content differs from existing", async () => {
		mockFetch
			.mockResolvedValueOnce(
				ikSuccess([
					{ id: 7, type: "A", source: "app", target: "1.1.1.1", ttl: 300 },
				]),
			)
			.mockResolvedValueOnce(ikSuccess({ id: 50 }));

		const result = await infomaniakClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "A",
			name: "app.example.com",
			content: "1.2.3.4",
		});

		expect(result).toEqual({ id: "50" });
		const [url, init] = lastCall();
		expect(url).toBe("https://api.infomaniak.com/2/zones/example.com/records");
		expect(init.method).toBe("POST");
	});

	it("writes a root dot as the source for an apex record and strips the trailing dot", async () => {
		mockFetch
			.mockResolvedValueOnce(ikSuccess([]))
			.mockResolvedValueOnce(ikSuccess({ id: 43 }));

		await infomaniakClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "A",
			name: "example.com.",
			content: "1.2.3.4",
		});

		expect(lastBody().source).toBe(".");
	});

	it.each([".", "", "@"])(
		"matches an existing apex record stored with a %s source",
		async (source) => {
			mockFetch
				.mockResolvedValueOnce(
					ikSuccess([
						{ id: 8, type: "A", source, target: "1.2.3.4", ttl: 3600 },
					]),
				)
				.mockResolvedValueOnce(ikSuccess({ id: 8 }));

			const result = await infomaniakClient.upsertRecord(config, {
				zoneId: "example.com",
				type: "A",
				name: "example.com",
				content: "1.2.3.4",
			});

			expect(result).toEqual({ id: "8" });
			expect(lastCall()[1].method).toBe("PUT");
		},
	);

	it("matches the existing apex record instead of creating a duplicate", async () => {
		mockFetch
			.mockResolvedValueOnce(
				ikSuccess([
					{
						id: 8,
						type: "TXT",
						source: ".",
						target: '"v=spf1 -all"',
						ttl: 3600,
					},
				]),
			)
			.mockResolvedValueOnce(ikSuccess({ id: 8 }));

		const result = await infomaniakClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "TXT",
			name: "example.com",
			content: "v=spf1 -all",
		});

		expect(result).toEqual({ id: "8" });
		const [url, init] = lastCall();
		expect(init.method).toBe("PUT");
		expect(url).toBe(
			"https://api.infomaniak.com/2/zones/example.com/records/8",
		);
		expect(lastBody().target).toBe('"v=spf1 -all"');
	});

	it("quotes a TXT target on write", async () => {
		mockFetch
			.mockResolvedValueOnce(ikSuccess([]))
			.mockResolvedValueOnce(ikSuccess({ id: 44 }));

		await infomaniakClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "TXT",
			name: "_acme-challenge.example.com",
			content: "token-value",
		});

		expect(lastBody().target).toBe('"token-value"');
	});

	it("does not double-quote a TXT target that is already quoted", async () => {
		mockFetch
			.mockResolvedValueOnce(ikSuccess([]))
			.mockResolvedValueOnce(ikSuccess({ id: 45 }));

		await infomaniakClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "TXT",
			name: "_acme-challenge.example.com",
			content: '"token-value"',
		});

		expect(lastBody().target).toBe('"token-value"');
	});

	it("queries the API with a source and type filter instead of the whole zone", async () => {
		mockFetch
			.mockResolvedValueOnce(ikSuccess([]))
			.mockResolvedValueOnce(ikSuccess({ id: 50 }));

		await infomaniakClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "A",
			name: "app.example.com",
			content: "1.2.3.4",
		});

		const [url] = mockFetch.mock.calls[0] as [string];
		expect(url).toContain("filter%5Bsource%5D=app");
		expect(url).toContain("filter%5Btypes%5D%5B%5D=A");
	});

	it("ignores a partial filter hit rather than overwriting a different record", async () => {
		// filter[source] matches substrings: asking for "auto" also returns
		// "autoconfig" and "autodiscover". Trusting it would overwrite one of them.
		mockFetch
			.mockResolvedValueOnce(
				ikSuccess([
					{
						id: 61,
						type: "CNAME",
						source: "autoconfig",
						target: "a.example.net",
						ttl: 300,
					},
					{
						id: 62,
						type: "CNAME",
						source: "autodiscover",
						target: "b.example.net",
						ttl: 300,
					},
				]),
			)
			.mockResolvedValueOnce(ikSuccess({ id: 63 }));

		const result = await infomaniakClient.upsertRecord(config, {
			zoneId: "example.com",
			type: "CNAME",
			name: "auto.example.com",
			content: "c.example.net",
		});

		expect(result).toEqual({ id: "63" });
		expect(lastCall()[1].method).toBe("POST");
	});
});

describe("infomaniakClient.updateRecord", () => {
	it("updates the record and keeps its id", async () => {
		mockFetch.mockResolvedValue(ikSuccess({ id: 7 }));

		const result = await infomaniakClient.updateRecord(
			config,
			"example.com",
			"7",
			{
				type: "CNAME",
				name: "www.example.com",
				content: "example.com",
				ttl: 900,
			},
		);

		expect(result).toEqual({ id: "7" });
		const [url, init] = lastCall();
		expect(url).toBe(
			"https://api.infomaniak.com/2/zones/example.com/records/7",
		);
		expect(init.method).toBe("PUT");
		expect(lastBody()).toEqual({
			type: "CNAME",
			source: "www",
			target: "example.com",
			ttl: 900,
		});
	});

	it("falls back to the default ttl when none is provided", async () => {
		mockFetch.mockResolvedValue(ikSuccess({ id: 7 }));

		await infomaniakClient.updateRecord(config, "example.com", "7", {
			type: "A",
			name: "app.example.com",
			content: "1.2.3.4",
		});

		expect(lastBody().ttl).toBe(300);
	});
});

describe("infomaniakClient.deleteRecord", () => {
	it("deletes the record", async () => {
		mockFetch.mockResolvedValue(ikSuccess(null));

		await infomaniakClient.deleteRecord(config, "example.com", "7");

		const [url, init] = lastCall();
		expect(url).toBe(
			"https://api.infomaniak.com/2/zones/example.com/records/7",
		);
		expect(init.method).toBe("DELETE");
	});

	it("propagates a delete failure", async () => {
		mockFetch.mockResolvedValue(ikError("Record not found", 404));

		await expect(
			infomaniakClient.deleteRecord(config, "example.com", "7"),
		).rejects.toThrow("Record not found");
	});
});

describe("infomaniakClient.testConnection", () => {
	it("resolves when the domain listing succeeds", async () => {
		mockFetch.mockResolvedValue(ikSuccess([]));

		await expect(
			infomaniakClient.testConnection(config),
		).resolves.toBeUndefined();
	});

	it("rejects on an invalid token", async () => {
		mockFetch.mockResolvedValue(ikError("Authorization required", 401));

		await expect(infomaniakClient.testConnection(config)).rejects.toThrow(
			"Infomaniak: request to /1/products?service_name=domain&per_page=1 failed: Authorization required",
		);
	});
});

describe("infomaniakClient.findRecordsByName", () => {
	it("filters server-side by source, all types, and keeps exact matches only", async () => {
		mockFetch.mockResolvedValue(
			ikSuccess([
				{ id: 1, type: "A", source: "app", target: "1.2.3.4", ttl: 300 },
				{ id: 2, type: "AAAA", source: "app", target: "::1", ttl: 300 },
				{ id: 3, type: "A", source: "myapp", target: "5.6.7.8", ttl: 300 },
				{ id: 4, type: "A", source: "app.dev", target: "5.6.7.8", ttl: 300 },
			]),
		);

		const records = await infomaniakClient.findRecordsByName(
			config,
			"example.com",
			"App.Example.com.",
		);

		const [url] = lastCall();
		expect(url).toContain("/2/zones/example.com/records?");
		expect(url).toContain("filter%5Bsource%5D=app");
		expect(url).not.toContain("filter%5Btypes%5D");
		expect(mockFetch).toHaveBeenCalledTimes(1);
		expect(records).toEqual([
			{
				id: "1",
				type: "A",
				name: "app.example.com",
				content: "1.2.3.4",
				ttl: 300,
			},
			{
				id: "2",
				type: "AAAA",
				name: "app.example.com",
				content: "::1",
				ttl: 300,
			},
		]);
	});

	it.each([".", "", "@"])(
		"finds apex records stored with a %s source",
		async (source) => {
			mockFetch.mockResolvedValue(
				ikSuccess([
					{ id: 5, type: "A", source, target: "1.2.3.4", ttl: 300 },
					{ id: 6, type: "A", source: "www", target: "1.2.3.4", ttl: 300 },
				]),
			);

			const records = await infomaniakClient.findRecordsByName(
				config,
				"example.com",
				"example.com",
			);

			expect(lastCall()[0]).toContain("filter%5Bsource%5D=.");
			expect(records).toEqual([
				{
					id: "5",
					type: "A",
					name: "example.com",
					content: "1.2.3.4",
					ttl: 300,
				},
			]);
		},
	);

	it("finds a wildcard record and unquotes TXT targets", async () => {
		mockFetch.mockResolvedValue(
			ikSuccess([
				{
					id: 7,
					type: "CNAME",
					source: "*",
					target: "lb.example.net",
					ttl: 300,
				},
				{ id: 8, type: "TXT", source: "*", target: '"hello"', ttl: 300 },
			]),
		);

		const records = await infomaniakClient.findRecordsByName(
			config,
			"example.com",
			"*.example.com",
		);

		expect(lastCall()[0]).toContain("filter%5Bsource%5D=*");
		expect(records.map((r) => [r.name, r.content])).toEqual([
			["*.example.com", "lb.example.net"],
			["*.example.com", "hello"],
		]);
	});
});
