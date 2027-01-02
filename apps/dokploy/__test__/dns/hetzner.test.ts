import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetch = vi.fn();
global.fetch = mockFetch as typeof fetch;

import { hetznerClient } from "@dokploy/server/utils/dns/hetzner";

const reply = (body: unknown, status = 200) =>
	mockFetch.mockResolvedValueOnce({
		ok: status < 400,
		status,
		json: async () => body,
	});

const page = (key: string, items: unknown[], next_page: number | null = null) =>
	reply({ [key]: items, meta: { pagination: { next_page } } });

const action = (status = "success", error?: { message: string }) =>
	reply({ action: { id: 1, status, error } }, 201);

const request = (index: number) => {
	const [url, init] = mockFetch.mock.calls[index] as [string, RequestInit];
	return {
		method: init.method,
		path: url.replace("https://api.hetzner.cloud/v1", ""),
		body: init.body && JSON.parse(init.body as string),
	};
};

const config = { providerType: "hetzner" as const, apiToken: "token" };
const record = {
	zoneId: "example.com",
	type: "A" as const,
	name: "app.example.com",
	content: "1.2.3.4",
};

beforeEach(() => {
	mockFetch.mockReset();
});

describe("hetznerClient", () => {
	it("lists primary zones across pages", async () => {
		page("zones", [{ name: "a.com", mode: "primary" }], 2);
		page("zones", [
			{ name: "b.com", mode: "primary" },
			{ name: "c.com", mode: "secondary" },
		]);

		expect(await hetznerClient.listZones(config)).toEqual([
			{ id: "a.com", name: "a.com" },
			{ id: "b.com", name: "b.com" },
		]);
		expect(request(1).path).toBe("/zones?per_page=50&page=2");
	});

	it("lists record sets with full names and plain TXT values", async () => {
		page("rrsets", [
			{
				id: "@/A",
				name: "@",
				type: "A",
				ttl: 600,
				records: [{ value: "1.1.1.1" }, { value: "2.2.2.2" }],
			},
			{
				id: "www/TXT",
				name: "www",
				type: "TXT",
				ttl: null,
				records: [{ value: '"say \\"hi\\"" " again"' }],
			},
		]);

		expect(await hetznerClient.listRecords(config, "example.com")).toEqual([
			{
				id: "@/A",
				type: "A",
				name: "example.com",
				content: "1.1.1.1\n2.2.2.2",
				ttl: 600,
			},
			{
				id: "www/TXT",
				type: "TXT",
				name: "www.example.com",
				content: 'say "hi" again',
				ttl: 1,
			},
		]);
	});

	it("only adds the values the record set is missing", async () => {
		reply({ rrsets: [{ records: [{ value: "1.2.3.4" }] }] });
		action();

		const result = await hetznerClient.upsertRecord(config, {
			...record,
			content: "1.2.3.4\n5.6.7.8",
		});

		expect(result).toEqual({ id: "app/A" });
		expect(request(1)).toEqual({
			method: "POST",
			path: "/zones/example.com/rrsets/app/A/actions/add_records",
			body: { records: [{ value: "5.6.7.8" }] },
		});
	});

	it("quotes TXT values in chunks of 255 characters", async () => {
		reply({ rrsets: [] });
		action();

		await hetznerClient.upsertRecord(config, {
			...record,
			type: "TXT",
			name: "example.com",
			content: `${"a".repeat(254)}"b`,
		});

		expect(request(1).path).toContain("/rrsets/@/TXT/");
		expect(request(1).body.records).toEqual([
			{ value: `"${"a".repeat(254)}\\"" "b"` },
		]);
	});

	it("makes hostnames absolute", async () => {
		reply({ rrsets: [] });
		action();

		await hetznerClient.upsertRecord(config, {
			...record,
			type: "MX",
			content: "10 a.example.com\n20 b.example.com.",
		});

		expect(request(1).body.records).toEqual([
			{ value: "10 a.example.com." },
			{ value: "20 b.example.com." },
		]);
	});

	it("updates values and TTL in place", async () => {
		action();
		action();

		await hetznerClient.updateRecord(config, "example.com", "app/A", {
			...record,
			ttl: 120,
		});

		expect(request(0)).toMatchObject({
			path: "/zones/example.com/rrsets/app/A/actions/set_records",
			body: { records: [{ value: "1.2.3.4" }] },
		});
		expect(request(1)).toMatchObject({
			path: "/zones/example.com/rrsets/app/A/actions/change_ttl",
			body: { ttl: 120 },
		});
	});

	it("creates the new record set before deleting the old one on rename", async () => {
		action();
		action();

		const result = await hetznerClient.updateRecord(
			config,
			"example.com",
			"old/A",
			record,
		);

		expect(result).toEqual({ id: "app/A" });
		expect(request(0)).toMatchObject({
			method: "POST",
			path: "/zones/example.com/rrsets",
			body: { name: "app", type: "A", ttl: null },
		});
		expect(request(1)).toMatchObject({
			method: "DELETE",
			path: "/zones/example.com/rrsets/old/A",
		});
	});

	it("keeps the old record set when the new one is rejected", async () => {
		reply({ error: { message: "invalid value" } }, 422);

		await expect(
			hetznerClient.updateRecord(config, "example.com", "old/A", record),
		).rejects.toThrow("Hetzner: invalid value");
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});

	it("waits for running actions and reports the failed ones", async () => {
		action("running");
		action("error", { message: "zone is locked" });

		await expect(
			hetznerClient.deleteRecord(config, "example.com", "app/A"),
		).rejects.toThrow("Hetzner: zone is locked");
		expect(request(1).path).toBe("/actions/1");
	});
});
