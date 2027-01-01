import { parspackClient as client } from "@dokploy/server/utils/dns/parspack";
import { beforeEach, describe, expect, it, vi } from "vitest";

const config = { providerType: "parspack" as const, apiToken: "test-token" };
const zoneId = "2be0fdc4-8fd7-4d27-94b8-0c878ddebb21";
const zone = "example.org";
const base = "https://my.parspack.com/cdnapi/external/api";
const input = {
	zoneId,
	type: "A" as const,
	name: "www.example.org",
	content: "192.0.2.4",
};
const set = {
	zone,
	host: "www",
	type: "A",
	ttl: 300,
	proxy: "cdn-static-caching",
	load_balance_id: "lb",
	records: [
		{ content: "192.0.2.1", disabled: false },
		{ content: "192.0.2.2", disabled: true },
	],
};

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal("fetch", fetchMock);
});
const returns = (...results: unknown[]) => {
	for (const data of results)
		fetchMock.mockResolvedValueOnce(Response.json({ success: true, data }));
};
const lastPayload = () =>
	JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body));

describe("Parspack CDN DNS", () => {
	it("uses bearer authentication and maps the zone UUID rather than the service ID", async () => {
		returns([{ uuid: zoneId, id: "short-id", target_domain: zone }], []);
		expect(await client.listZones(config)).toEqual([
			{ id: zoneId, name: zone },
		]);
		await client.testConnection(config);
		expect(fetchMock).toHaveBeenCalledWith(
			`${base}/v1/zones`,
			expect.objectContaining({
				method: "GET",
				headers: expect.objectContaining({
					Authorization: "Bearer test-token",
				}),
			}),
		);
	});
	it("propagates API and non-JSON connection errors", async () => {
		fetchMock.mockResolvedValueOnce(
			Response.json(
				{ success: false, message: "Invalid token" },
				{ status: 401 },
			),
		);
		await expect(client.testConnection(config)).rejects.toThrow(
			"Invalid token",
		);
		fetchMock.mockResolvedValueOnce(
			new Response("Unavailable", { status: 503 }),
		);
		await expect(client.testConnection(config)).rejects.toThrow("503");
	});
	it("creates an apex record in an empty zone using its name and direct mode", async () => {
		returns([], [{ uuid: zoneId, target_domain: zone }], []);
		await client.upsertRecord(config, { ...input, name: "EXAMPLE.ORG." });
		expect(fetchMock.mock.lastCall?.[0]).toBe(
			`${base}/v2/zones/${zoneId}/dns-records`,
		);
		expect(lastPayload()).toEqual({
			host: "@",
			type: "A",
			ttl: 3600,
			proxy: "direct",
			record: { content: input.content },
		});
	});
	it("appends only the new value and retains the existing set settings", async () => {
		returns([set], []);
		await client.upsertRecord(config, input);
		expect(fetchMock.mock.lastCall?.[1]?.method).toBe("POST");
		expect(lastPayload()).toEqual({
			host: "www",
			type: "A",
			ttl: 300,
			proxy: set.proxy,
			load_balance_id: "lb",
			record: { content: input.content },
		});
	});
	it("does not append an existing value when creation is retried", async () => {
		returns([set]);
		await client.upsertRecord(config, { ...input, content: "192.0.2.1" });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
	it("edits and then deletes one IP while preserving its sibling and the group's CDN settings", async () => {
		const updated = {
			...set,
			records: [{ ...set.records[0], content: input.content }, set.records[1]],
		};
		returns([set], [set], [], [updated], []);
		const [first] = await client.listRecords(config, zoneId);
		const { id } = await client.updateRecord(config, zoneId, first!.id, input);
		expect(id).not.toBe(first!.id);
		expect(fetchMock.mock.lastCall?.[1]?.method).toBe("PUT");
		expect(lastPayload()).toEqual({
			host: "www",
			type: "A",
			ttl: 300,
			proxy: set.proxy,
			load_balance_id: "lb",
			records: updated.records,
		});
		await client.deleteRecord(config, zoneId, id);
		expect(fetchMock.mock.lastCall?.[1]?.method).toBe("DELETE");
		expect(lastPayload()).toEqual({
			host: "www",
			type: "A",
			record: { content: input.content },
		});
	});
	it.each([
		[
			"MX",
			{ priority: 10, content: "mail.example.org." },
			"10 mail.example.org.",
		],
		[
			"SRV",
			{ priority: 0, weight: 5, port: 443, content: "sip.example.org." },
			"0 5 443 sip.example.org.",
		],
		[
			"CAA",
			{ flags: 0, tag: "issue", content: '"letsencrypt.org"' },
			'0 issue "letsencrypt.org"',
		],
		["CNAME", { content: "www.example.org." }, "www.example.org."],
		["NS", { content: "ns.example.org." }, "ns.example.org."],
		["TXT", { content: "some text" }, "some text"],
	] as const)("round-trips %s records", async (type, value, expected) => {
		const group = { ...set, type, host: "@", records: [value] };
		returns([group], [group], []);
		const [row] = await client.listRecords(config, zoneId);
		expect(row).toMatchObject({ type, name: zone, content: expected });
		await client.updateRecord(config, zoneId, row!.id, {
			type,
			name: zone,
			content: expected,
		});
		expect(lastPayload().records).toEqual([value]);
	});
	it("recognizes a DNS target normalized by the provider when retrying an upsert", async () => {
		returns([
			{
				...set,
				host: "WWW",
				type: "MX",
				records: [{ priority: "10", content: "mail.example.org." }],
			},
		]);
		await client.upsertRecord(config, {
			...input,
			type: "MX",
			content: "10 Mail.Example.Org",
		});
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
	it("rejects ambiguous deletion by raw content", async () => {
		const mx = {
			...set,
			type: "MX",
			records: [
				{ priority: 10, content: "mail.example.org" },
				{ priority: 20, content: "mail.example.org" },
			],
		};
		returns([mx], [mx]);
		const [first, second] = await client.listRecords(config, zoneId);
		expect(first!.id).not.toBe(second!.id);
		await expect(
			client.deleteRecord(config, zoneId, first!.id),
		).rejects.toThrow("multiple values");
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
	it("rejects stale IDs and changes to the set identity before writing", async () => {
		returns([set], [set], []);
		const [row] = await client.listRecords(config, zoneId);
		await expect(
			client.updateRecord(config, zoneId, row!.id, { ...input, name: "other" }),
		).rejects.toThrow("host and type");
		await expect(client.deleteRecord(config, zoneId, row!.id)).rejects.toThrow(
			"no longer exists",
		);
		expect(
			fetchMock.mock.calls.every(([, init]) => init?.method === "GET"),
		).toBe(true);
	});
	it("rejects unsupported record types and TTLs", async () => {
		await expect(
			client.upsertRecord(config, { ...input, type: "AAAA" }),
		).rejects.toThrow("unsupported record type");
		returns([set]);
		await expect(
			client.upsertRecord(config, { ...input, ttl: 42 }),
		).rejects.toThrow("unsupported TTL");
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
	it("serializes concurrent updates to different values in the same zone", async () => {
		const afterFirst = {
			...set,
			records: [{ ...set.records[0], content: input.content }, set.records[1]],
		};
		returns([set], [set], [], [afterFirst], []);
		const [a, b] = await client.listRecords(config, zoneId);
		await Promise.all([
			client.updateRecord(config, zoneId, a!.id, input),
			client.updateRecord(config, zoneId, b!.id, {
				...input,
				content: "192.0.2.5",
			}),
		]);
		expect(lastPayload().records).toEqual([
			afterFirst.records[0],
			{ ...set.records[1], content: "192.0.2.5" },
		]);
	});
});
