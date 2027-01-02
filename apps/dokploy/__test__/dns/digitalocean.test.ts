import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetch = vi.fn();
global.fetch = mockFetch as typeof fetch;

import { digitaloceanClient } from "@dokploy/server/utils/dns/digitalocean";

const reply = (body: unknown, status = 200) =>
	mockFetch.mockResolvedValueOnce({
		ok: status < 400,
		status,
		json: async () => body,
	});

const request = (index: number) => {
	const [url, init] = mockFetch.mock.calls[index] as [string, RequestInit];
	return {
		method: init.method,
		path: url.replace("https://api.digitalocean.com/v2", ""),
		body: init.body && JSON.parse(init.body as string),
	};
};

const config = { providerType: "digitalocean" as const, apiToken: "token" };
const zoneId = "example.com";
const record = {
	type: "A" as const,
	name: "app.example.com",
	content: "1.2.3.4",
};

beforeEach(() => {
	mockFetch.mockReset();
});

describe("digitaloceanClient", () => {
	it("lists domains across pages", async () => {
		reply({
			domains: [{ name: "a.com" }],
			links: { pages: { next: "https://next" } },
		});
		reply({ domains: [{ name: "b.com" }], links: {} });

		expect(await digitaloceanClient.listZones(config)).toEqual([
			{ id: "a.com", name: "a.com" },
			{ id: "b.com", name: "b.com" },
		]);
		expect(request(1).path).toBe("/domains?per_page=200&page=2");
	});

	it("lists records with full names and inline fields", async () => {
		reply({
			domain_records: [
				{ id: 1, type: "A", name: "@", data: "1.2.3.4", ttl: 1800 },
				{ id: 2, type: "CNAME", name: "www", data: "@", ttl: 1800 },
				{
					id: 3,
					type: "MX",
					name: "@",
					data: "mail.example.com",
					priority: 10,
					ttl: 1800,
				},
				{
					id: 4,
					type: "CAA",
					name: "@",
					data: "letsencrypt.org",
					flags: 0,
					tag: "issue",
					ttl: 1800,
				},
			],
		});

		const records = await digitaloceanClient.listRecords(config, zoneId);

		expect(records.map(({ name, content }) => [name, content])).toEqual([
			["example.com", "1.2.3.4"],
			["www.example.com", "example.com"],
			["example.com", "10 mail.example.com"],
			["example.com", '0 issue "letsencrypt.org"'],
		]);
	});

	it.each([
		["CNAME", "app.example.com", { data: "app.example.com." }],
		["MX", "5 mail.example.com", { priority: 5, data: "mail.example.com." }],
		["MX", "mail.example.com", { priority: 10, data: "mail.example.com." }],
		[
			"SRV",
			"1 10 5269 talk.example.com",
			{ priority: 1, weight: 10, port: 5269, data: "talk.example.com." },
		],
		[
			"CAA",
			'0 issue "letsencrypt.org"',
			{ flags: 0, tag: "issue", data: "letsencrypt.org." },
		],
		[
			"CAA",
			'0 iodef "mailto:a@example.com"',
			{ flags: 0, tag: "iodef", data: "mailto:a@example.com" },
		],
		["TXT", "v=spf1  -all", { data: "v=spf1  -all" }],
	] as const)("creates %s %s", async (type, content, expected) => {
		reply({ domain_records: [] });
		reply({ domain_record: { id: 9 } }, 201);

		const result = await digitaloceanClient.upsertRecord(config, {
			zoneId,
			type,
			name: "x.example.com",
			content,
		});

		expect(result).toEqual({ id: "9" });
		expect(request(1)).toEqual({
			method: "POST",
			path: "/domains/example.com/records",
			body: { type, name: "x", ...expected },
		});
	});

	it("updates a record in place", async () => {
		reply({ domain_record: { id: 9, type: "A" } });
		reply({ domain_record: { id: 9 } });

		await digitaloceanClient.updateRecord(config, zoneId, "9", {
			...record,
			ttl: 300,
		});

		expect(request(1)).toEqual({
			method: "PUT",
			path: "/domains/example.com/records/9",
			body: { type: "A", name: "app", ttl: 300, data: "1.2.3.4" },
		});
	});

	it("keeps the old record when a type change is rejected", async () => {
		reply({ domain_record: { id: 9, type: "TXT" } });
		reply({ domain_records: [] });
		reply({ message: "Data is invalid" }, 422);

		await expect(
			digitaloceanClient.updateRecord(config, zoneId, "9", record),
		).rejects.toThrow("DigitalOcean: Data is invalid");
		expect(mockFetch).toHaveBeenCalledTimes(3);
	});

	it("handles the empty response of a delete", async () => {
		reply(undefined, 204);

		await digitaloceanClient.deleteRecord(config, zoneId, "9");

		expect(request(0)).toMatchObject({
			method: "DELETE",
			path: "/domains/example.com/records/9",
		});
	});
});
