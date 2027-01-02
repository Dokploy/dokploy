import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetch = vi.fn();
global.fetch = mockFetch as typeof fetch;

import { parspackClient } from "@dokploy/server/utils/dns/parspack";

const reply = (data: unknown) =>
	mockFetch.mockResolvedValueOnce({
		ok: true,
		json: async () => ({ success: true, data }),
	});

const lastRequest = () => {
	const [, init] = mockFetch.mock.lastCall as [string, RequestInit];
	return { method: init.method, body: JSON.parse(init.body as string) };
};

const config = { providerType: "parspack" as const, apiToken: "token" };
const zoneId = "zone-uuid";
const zones = [{ uuid: zoneId, target_domain: "example.com" }];
const set = {
	zone: "example.com",
	host: "www",
	type: "A",
	ttl: 300,
	proxy: "cdn-smart-caching",
	load_balance_id: "lb",
	records: [
		{ content: "1.1.1.1", disabled: false },
		{ content: "2.2.2.2", disabled: true },
	],
};
const record = {
	type: "A" as const,
	name: "www.example.com",
	content: "3.3.3.3",
};

beforeEach(() => {
	mockFetch.mockReset();
});

describe("parspackClient", () => {
	it("identifies zones by uuid", async () => {
		reply(zones);

		expect(await parspackClient.listZones(config)).toEqual([
			{ id: zoneId, name: "example.com" },
		]);
	});

	it("lists one record per value", async () => {
		reply([
			set,
			{
				...set,
				host: "@",
				type: "MX",
				records: [{ content: "mail.example.com", priority: 10 }],
			},
		]);

		const records = await parspackClient.listRecords(config, zoneId);

		expect(records.map(({ id, name }) => [id, name])).toEqual([
			["www/A/1.1.1.1", "www.example.com"],
			["www/A/2.2.2.2", "www.example.com"],
			["@/MX/10 mail.example.com", "example.com"],
		]);
	});

	it("adds a value with the settings of its record set", async () => {
		reply(zones);
		reply([set]);
		reply(null);

		await parspackClient.upsertRecord(config, { ...record, zoneId });

		expect(lastRequest()).toEqual({
			method: "POST",
			body: {
				host: "www",
				type: "A",
				ttl: 300,
				proxy: "cdn-smart-caching",
				load_balance_id: "lb",
				record: { content: "3.3.3.3" },
			},
		});
	});

	it("does not add a value twice", async () => {
		reply(zones);
		reply([set]);

		await parspackClient.upsertRecord(config, {
			...record,
			zoneId,
			content: "1.1.1.1",
		});

		expect(mockFetch).toHaveBeenCalledTimes(2);
	});

	it("edits one value and keeps the others", async () => {
		reply([set]);
		reply(null);

		const result = await parspackClient.updateRecord(
			config,
			zoneId,
			"www/A/1.1.1.1",
			record,
		);

		expect(result).toEqual({ id: "www/A/3.3.3.3" });
		expect(lastRequest()).toMatchObject({
			method: "PUT",
			body: {
				ttl: 300,
				proxy: "cdn-smart-caching",
				records: [
					{ content: "3.3.3.3", disabled: false },
					{ content: "2.2.2.2", disabled: true },
				],
			},
		});
	});

	it("deletes only the selected value", async () => {
		reply([set]);
		reply(null);

		await parspackClient.deleteRecord(config, zoneId, "www/A/2.2.2.2");

		expect(lastRequest()).toEqual({
			method: "DELETE",
			body: { host: "www", type: "A", record: { content: "2.2.2.2" } },
		});
	});

	it.each([
		["MX", "5 mail.example.com", { priority: 5, content: "mail.example.com" }],
		[
			"SRV",
			"1 10 5269 talk.example.com",
			{ priority: 1, weight: 10, port: 5269, content: "talk.example.com" },
		],
		[
			"CAA",
			'0 issue "letsencrypt.org"',
			{ flags: 0, tag: "issue", content: '"letsencrypt.org"' },
		],
	] as const)(
		"splits the fields of %s records",
		async (type, content, value) => {
			reply(zones);
			reply([]);
			reply(null);

			await parspackClient.upsertRecord(config, {
				...record,
				zoneId,
				type,
				content,
			});

			expect(lastRequest().body).toMatchObject({
				ttl: 3600,
				proxy: "direct",
				record: value,
			});
		},
	);
});
