import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetch = vi.fn();
global.fetch = mockFetch as typeof fetch;

import { hostingerClient } from "@dokploy/server/utils/dns/hostinger";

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
		path: url.replace("https://developers.hostinger.com", ""),
		body: init.body && JSON.parse(init.body as string),
	};
};

const config = { providerType: "hostinger" as const, apiToken: "token" };
const record = {
	type: "A" as const,
	name: "app.example.com",
	content: "1.2.3.4",
};

beforeEach(() => {
	mockFetch.mockReset();
});

describe("hostingerClient", () => {
	it("lists only active domains", async () => {
		reply([
			{ domain: "example.com", status: "active" },
			{ domain: "old.com", status: "expired" },
			{ domain: null, status: "pending_setup" },
		]);

		expect(await hostingerClient.listZones(config)).toEqual([
			{ id: "example.com", name: "example.com" },
		]);
	});

	it("lists one record per enabled value", async () => {
		reply([
			{
				name: "@",
				type: "TXT",
				ttl: 3600,
				records: [
					{ content: '"v=spf1 -all"', is_disabled: false },
					{ content: '"disabled"', is_disabled: true },
				],
			},
			{
				name: "www",
				type: "A",
				ttl: 300,
				records: [
					{ content: "1.1.1.1", is_disabled: false },
					{ content: "2.2.2.2", is_disabled: false },
				],
			},
		]);

		const records = await hostingerClient.listRecords(config, "example.com");

		expect(records.map(({ name, content }) => [name, content])).toEqual([
			["example.com", "v=spf1 -all"],
			["www.example.com", "1.1.1.1"],
			["www.example.com", "2.2.2.2"],
		]);
		expect(records[0]?.id).toBe('@/TXT/"v=spf1 -all"');
	});

	it("adds a record without touching the other values", async () => {
		reply({ message: "ok" });

		const result = await hostingerClient.upsertRecord(config, {
			...record,
			zoneId: "example.com",
		});

		expect(result).toEqual({ id: "app/A/1.2.3.4" });
		expect(request(0)).toEqual({
			method: "POST",
			path: "/api/dns/v1/zones/example.com/records",
			body: { name: "app", type: "A", content: "1.2.3.4" },
		});
	});

	it("replaces a single value in place", async () => {
		reply({ message: "ok" });

		await hostingerClient.updateRecord(config, "example.com", "app/A/9.9.9.9", {
			...record,
			ttl: 300,
		});

		expect(request(0)).toMatchObject({
			method: "PATCH",
			body: {
				name: "app",
				type: "A",
				content: "9.9.9.9",
				new_content: "1.2.3.4",
				ttl: 300,
			},
		});
	});

	it("adds the new record before deleting the old one on rename", async () => {
		reply({ message: "ok" });
		reply({ message: "ok" });

		await hostingerClient.updateRecord(
			config,
			"example.com",
			"old/A/1.2.3.4",
			record,
		);

		expect(request(0)).toMatchObject({ method: "POST", body: { name: "app" } });
		expect(request(1)).toMatchObject({
			method: "DELETE",
			body: { filters: [{ name: "old", type: "A", content: "1.2.3.4" }] },
		});
	});

	it("deletes only the selected value, even when it contains slashes", async () => {
		reply({ message: "ok" });

		await hostingerClient.deleteRecord(config, "example.com", '@/TXT/"a/b=c"');

		expect(request(0).body).toEqual({
			filters: [{ name: "@", type: "TXT", content: '"a/b=c"' }],
		});
	});

	it("surfaces the API error and keeps the old record", async () => {
		reply({ message: "The content field is invalid" }, 422);

		await expect(
			hostingerClient.updateRecord(
				config,
				"example.com",
				"old/A/1.2.3.4",
				record,
			),
		).rejects.toThrow("Hostinger: The content field is invalid");
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});
});
