import { beforeEach, describe, expect, it, vi } from "vitest";

type HasInput = { input: any };

const {
	send,
	Route53Client,
	ListHostedZonesCommand,
	ListResourceRecordSetsCommand,
	ChangeResourceRecordSetsCommand,
} = vi.hoisted(() => {
	class FakeCommand {
		input: any;
		constructor(input: any) {
			this.input = input;
		}
	}
	const send = vi.fn();
	class Route53Client {
		send(command: unknown) {
			return send(command);
		}
	}
	return {
		send,
		Route53Client,
		ListHostedZonesCommand: class extends FakeCommand {},
		ListResourceRecordSetsCommand: class extends FakeCommand {},
		ChangeResourceRecordSetsCommand: class extends FakeCommand {},
	};
});

vi.mock("@aws-sdk/client-route-53", () => ({
	Route53Client,
	ListHostedZonesCommand,
	ListResourceRecordSetsCommand,
	ChangeResourceRecordSetsCommand,
}));

import { route53Client } from "@dokploy/server/utils/dns/route53";

const config = {
	providerType: "route53" as const,
	accessKeyId: "AKIA_TEST",
	secretAccessKey: "secret",
};

beforeEach(() => {
	send.mockReset();
});

describe("route53Client.listZones", () => {
	it("strips the hostedzone prefix and the trailing dot", async () => {
		send.mockResolvedValueOnce({
			HostedZones: [{ Id: "/hostedzone/Z123", Name: "example.com." }],
			IsTruncated: false,
		});

		const zones = await route53Client.listZones(config);

		expect(zones).toEqual([{ id: "Z123", name: "example.com" }]);
	});

	it("follows the marker until IsTruncated is false", async () => {
		send
			.mockResolvedValueOnce({
				HostedZones: [{ Id: "/hostedzone/Z1", Name: "a.com." }],
				IsTruncated: true,
				NextMarker: "marker-1",
			})
			.mockResolvedValueOnce({
				HostedZones: [{ Id: "/hostedzone/Z2", Name: "b.com." }],
				IsTruncated: false,
			});

		const zones = await route53Client.listZones(config);

		expect(zones).toEqual([
			{ id: "Z1", name: "a.com" },
			{ id: "Z2", name: "b.com" },
		]);
		expect(send).toHaveBeenCalledTimes(2);
		expect((send.mock.calls[1]?.[0] as HasInput).input.Marker).toBe("marker-1");
	});
});

describe("route53Client.listRecords", () => {
	it("builds a type:name id and strips the trailing dot from the name", async () => {
		send.mockResolvedValueOnce({
			ResourceRecordSets: [
				{
					Name: "app.example.com.",
					Type: "A",
					TTL: 300,
					ResourceRecords: [{ Value: "1.2.3.4" }],
				},
			],
			IsTruncated: false,
		});

		const records = await route53Client.listRecords(config, "Z123");

		expect(records).toEqual([
			{
				id: "A:app.example.com",
				type: "A",
				name: "app.example.com",
				content: "1.2.3.4",
				ttl: 300,
			},
		]);
	});

	it("decodes octal escapes such as \\052 for wildcard names", async () => {
		send.mockResolvedValueOnce({
			ResourceRecordSets: [
				{
					Name: "\\052.example.com.",
					Type: "A",
					TTL: 300,
					ResourceRecords: [{ Value: "1.2.3.4" }],
				},
			],
			IsTruncated: false,
		});

		const records = await route53Client.listRecords(config, "Z123");

		expect(records[0]).toMatchObject({
			id: "A:*.example.com",
			name: "*.example.com",
		});
	});

	it("keeps escaped dots so they stay distinct from label separators", async () => {
		send.mockResolvedValueOnce({
			ResourceRecordSets: [
				{
					Name: "a\\056b.example.com.",
					Type: "A",
					TTL: 300,
					ResourceRecords: [{ Value: "1.2.3.4" }],
				},
				{
					Name: "a.b.example.com.",
					Type: "A",
					TTL: 300,
					ResourceRecords: [{ Value: "5.6.7.8" }],
				},
			],
			IsTruncated: false,
		});

		const records = await route53Client.listRecords(config, "Z123");

		expect(records.map((r) => r.id)).toEqual([
			"A:a\\056b.example.com",
			"A:a.b.example.com",
		]);
	});

	it("skips record sets with no ResourceRecords (e.g. alias targets)", async () => {
		send.mockResolvedValueOnce({
			ResourceRecordSets: [
				{ Name: "alias.example.com.", Type: "A", ResourceRecords: [] },
			],
			IsTruncated: false,
		});

		const records = await route53Client.listRecords(config, "Z123");

		expect(records).toEqual([]);
	});

	it("joins multiple values for the same record", async () => {
		send.mockResolvedValueOnce({
			ResourceRecordSets: [
				{
					Name: "example.com.",
					Type: "NS",
					TTL: 172800,
					ResourceRecords: [
						{ Value: "ns1.example.com" },
						{ Value: "ns2.example.com" },
					],
				},
			],
			IsTruncated: false,
		});

		const records = await route53Client.listRecords(config, "Z123");

		expect(records[0]?.content).toBe("ns1.example.com\nns2.example.com");
	});
});

const hostedZoneResponse = {
	HostedZones: [{ Id: "/hostedzone/Z123", Name: "example.com." }],
	IsTruncated: false,
};

describe("route53Client.upsertRecord", () => {
	it("sends a single UPSERT change when nothing exists yet", async () => {
		send
			.mockResolvedValueOnce(hostedZoneResponse)
			.mockResolvedValueOnce({ ResourceRecordSets: [] })
			.mockResolvedValueOnce({});

		const result = await route53Client.upsertRecord(config, {
			zoneId: "Z123",
			type: "A",
			name: "app.example.com",
			content: "1.2.3.4",
		});

		expect(result).toEqual({ id: "A:app.example.com" });
		const command = send.mock.calls[2]?.[0] as HasInput;
		expect(command.input.HostedZoneId).toBe("Z123");
		expect(command.input.ChangeBatch.Changes).toEqual([
			{
				Action: "UPSERT",
				ResourceRecordSet: {
					Name: "app.example.com.",
					Type: "A",
					TTL: 300,
					ResourceRecords: [{ Value: "1.2.3.4" }],
				},
			},
		]);
	});

	it("qualifies relative record names against the hosted zone", async () => {
		send
			.mockResolvedValueOnce(hostedZoneResponse)
			.mockResolvedValueOnce({ ResourceRecordSets: [] })
			.mockResolvedValueOnce({});

		const result = await route53Client.upsertRecord(config, {
			zoneId: "Z123",
			type: "TXT",
			name: "test",
			content: '"test"',
		});

		expect(result).toEqual({ id: "TXT:test.example.com" });
		const lookup = send.mock.calls[1]?.[0] as HasInput;
		expect(lookup.input.StartRecordName).toBe("test.example.com.");
		const command = send.mock.calls[2]?.[0] as HasInput;
		expect(command.input.ChangeBatch.Changes[0].ResourceRecordSet.Name).toBe(
			"test.example.com.",
		);
	});

	it("maps @ and empty names to the zone apex", async () => {
		for (const inputName of ["@", "", " . "]) {
			send.mockReset();
			send
				.mockResolvedValueOnce(hostedZoneResponse)
				.mockResolvedValueOnce({ ResourceRecordSets: [] })
				.mockResolvedValueOnce({});

			const result = await route53Client.upsertRecord(config, {
				zoneId: "Z123",
				type: "A",
				name: inputName,
				content: "1.2.3.4",
			});

			expect(result).toEqual({ id: "A:example.com" });
			const command = send.mock.calls[2]?.[0] as HasInput;
			expect(command.input.ChangeBatch.Changes[0].ResourceRecordSet.Name).toBe(
				"example.com.",
			);
		}
	});

	it("qualifies multi-label relative names and suffixes that only partially match the zone", async () => {
		for (const [inputName, expected] of [
			["api.v1", "api.v1.example.com"],
			["myexample.com", "myexample.com.example.com"],
		] as const) {
			send.mockReset();
			send
				.mockResolvedValueOnce(hostedZoneResponse)
				.mockResolvedValueOnce({ ResourceRecordSets: [] })
				.mockResolvedValueOnce({});

			const result = await route53Client.upsertRecord(config, {
				zoneId: "Z123",
				type: "A",
				name: inputName,
				content: "1.2.3.4",
			});

			expect(result).toEqual({ id: `A:${expected}` });
			const command = send.mock.calls[2]?.[0] as HasInput;
			expect(command.input.ChangeBatch.Changes[0].ResourceRecordSet.Name).toBe(
				`${expected}.`,
			);
		}
	});

	it("merges existing values case-insensitively when given an uppercase relative name", async () => {
		send
			.mockResolvedValueOnce(hostedZoneResponse)
			.mockResolvedValueOnce({
				ResourceRecordSets: [
					{
						Name: "app.example.com.",
						Type: "A",
						TTL: 300,
						ResourceRecords: [{ Value: "1.1.1.1" }],
					},
				],
			})
			.mockResolvedValueOnce({});

		await route53Client.upsertRecord(config, {
			zoneId: "Z123",
			type: "A",
			name: "APP",
			content: "2.2.2.2",
		});

		const command = send.mock.calls[2]?.[0] as HasInput;
		expect(
			command.input.ChangeBatch.Changes[0].ResourceRecordSet.ResourceRecords,
		).toEqual([{ Value: "1.1.1.1" }, { Value: "2.2.2.2" }]);
	});

	it("keeps the values already in the record set", async () => {
		send
			.mockResolvedValueOnce(hostedZoneResponse)
			.mockResolvedValueOnce({
				ResourceRecordSets: [
					{
						Name: "app.example.com.",
						Type: "A",
						TTL: 300,
						ResourceRecords: [{ Value: "1.1.1.1" }, { Value: "2.2.2.2" }],
					},
				],
			})
			.mockResolvedValueOnce({});

		await route53Client.upsertRecord(config, {
			zoneId: "Z123",
			type: "A",
			name: "app.example.com",
			content: "3.3.3.3",
		});

		const command = send.mock.calls[2]?.[0] as HasInput;
		expect(
			command.input.ChangeBatch.Changes[0].ResourceRecordSet.ResourceRecords,
		).toEqual([
			{ Value: "1.1.1.1" },
			{ Value: "2.2.2.2" },
			{ Value: "3.3.3.3" },
		]);
	});

	it("does not duplicate a value that is already in the record set", async () => {
		send
			.mockResolvedValueOnce(hostedZoneResponse)
			.mockResolvedValueOnce({
				ResourceRecordSets: [
					{
						Name: "app.example.com.",
						Type: "A",
						TTL: 300,
						ResourceRecords: [{ Value: "1.1.1.1" }],
					},
				],
			})
			.mockResolvedValueOnce({});

		await route53Client.upsertRecord(config, {
			zoneId: "Z123",
			type: "A",
			name: "app.example.com",
			content: "1.1.1.1",
		});

		const command = send.mock.calls[2]?.[0] as HasInput;
		expect(
			command.input.ChangeBatch.Changes[0].ResourceRecordSet.ResourceRecords,
		).toEqual([{ Value: "1.1.1.1" }]);
	});

	it("wraps unquoted TXT values in double quotes", async () => {
		send
			.mockResolvedValueOnce(hostedZoneResponse)
			.mockResolvedValueOnce({ ResourceRecordSets: [] })
			.mockResolvedValueOnce({});

		await route53Client.upsertRecord(config, {
			zoneId: "Z123",
			type: "TXT",
			name: "example.com",
			content: 'v=spf1 ~all\n"already quoted"',
		});

		const command = send.mock.calls[2]?.[0] as HasInput;
		expect(
			command.input.ChangeBatch.Changes[0].ResourceRecordSet.ResourceRecords,
		).toEqual([{ Value: '"v=spf1 ~all"' }, { Value: '"already quoted"' }]);
	});
});

describe("route53Client.updateRecord", () => {
	it("only UPSERTs when the name/type identity did not change", async () => {
		send.mockResolvedValueOnce(hostedZoneResponse).mockResolvedValueOnce({});

		await route53Client.updateRecord(config, "Z123", "A:app.example.com", {
			type: "A",
			name: "app.example.com",
			content: "9.9.9.9",
		});

		expect(send).toHaveBeenCalledTimes(2);
		const command = send.mock.calls[1]?.[0] as HasInput;
		expect(command.input.ChangeBatch.Changes).toHaveLength(1);
		expect(command.input.ChangeBatch.Changes[0].Action).toBe("UPSERT");
	});

	it("treats a relative name matching the existing FQDN as the same identity", async () => {
		send.mockResolvedValueOnce(hostedZoneResponse).mockResolvedValueOnce({});

		const result = await route53Client.updateRecord(
			config,
			"Z123",
			"A:app.example.com",
			{
				type: "A",
				name: "app",
				content: "9.9.9.9",
			},
		);

		expect(result).toEqual({ id: "A:app.example.com" });
		expect(send).toHaveBeenCalledTimes(2);
		const command = send.mock.calls[1]?.[0] as HasInput;
		expect(command.input.ChangeBatch.Changes).toHaveLength(1);
		expect(command.input.ChangeBatch.Changes[0]).toMatchObject({
			Action: "UPSERT",
			ResourceRecordSet: { Name: "app.example.com." },
		});
	});

	it("deletes the old record set and creates the new one on rename", async () => {
		const existingSet = {
			Name: "old.example.com.",
			Type: "A",
			TTL: 300,
			ResourceRecords: [{ Value: "1.1.1.1" }],
		};
		send
			.mockResolvedValueOnce(hostedZoneResponse)
			.mockResolvedValueOnce({ ResourceRecordSets: [existingSet] }) // findExactRecordSet lookup
			.mockResolvedValueOnce({}); // ChangeResourceRecordSets

		const result = await route53Client.updateRecord(
			config,
			"Z123",
			"A:old.example.com",
			{
				type: "A",
				name: "new",
				content: "1.1.1.1",
			},
		);

		expect(result).toEqual({ id: "A:new.example.com" });
		const changeCommand = send.mock.calls[2]?.[0] as HasInput;
		expect(changeCommand.input.ChangeBatch.Changes).toEqual([
			{ Action: "DELETE", ResourceRecordSet: existingSet },
			{
				Action: "UPSERT",
				ResourceRecordSet: {
					Name: "new.example.com.",
					Type: "A",
					TTL: 300,
					ResourceRecords: [{ Value: "1.1.1.1" }],
				},
			},
		]);
	});

	it("keeps every line of a multi-value record set", async () => {
		send.mockResolvedValueOnce(hostedZoneResponse).mockResolvedValueOnce({});

		await route53Client.updateRecord(config, "Z123", "NS:example.com", {
			type: "NS",
			name: "example.com",
			content: "ns1.example.com\nns2.example.com\n\n  ns3.example.com  ",
		});

		const command = send.mock.calls[1]?.[0] as HasInput;
		expect(
			command.input.ChangeBatch.Changes[0].ResourceRecordSet.ResourceRecords,
		).toEqual([
			{ Value: "ns1.example.com" },
			{ Value: "ns2.example.com" },
			{ Value: "ns3.example.com" },
		]);
	});

	it("skips the DELETE when the old record no longer exists", async () => {
		send
			.mockResolvedValueOnce(hostedZoneResponse)
			.mockResolvedValueOnce({ ResourceRecordSets: [] })
			.mockResolvedValueOnce({});

		await route53Client.updateRecord(config, "Z123", "A:gone.example.com", {
			type: "A",
			name: "new.example.com",
			content: "1.1.1.1",
		});

		const changeCommand = send.mock.calls[2]?.[0] as HasInput;
		expect(changeCommand.input.ChangeBatch.Changes).toHaveLength(1);
		expect(changeCommand.input.ChangeBatch.Changes[0].Action).toBe("UPSERT");
	});
});

describe("route53Client.deleteRecord", () => {
	it("deletes the record set found by name/type", async () => {
		const existingSet = {
			Name: "app.example.com.",
			Type: "A",
			TTL: 300,
			ResourceRecords: [{ Value: "1.2.3.4" }],
		};
		send.mockResolvedValueOnce({ ResourceRecordSets: [existingSet] });
		send.mockResolvedValueOnce({});

		await route53Client.deleteRecord(config, "Z123", "A:app.example.com");

		const changeCommand = send.mock.calls[1]?.[0] as HasInput;
		expect(changeCommand.input.ChangeBatch.Changes).toEqual([
			{ Action: "DELETE", ResourceRecordSet: existingSet },
		]);
	});

	it("finds a wildcard record set that Route53 returns escaped", async () => {
		const existingSet = {
			Name: "\\052.example.com.",
			Type: "A",
			TTL: 300,
			ResourceRecords: [{ Value: "1.2.3.4" }],
		};
		send.mockResolvedValueOnce({ ResourceRecordSets: [existingSet] });
		send.mockResolvedValueOnce({});

		await route53Client.deleteRecord(config, "Z123", "A:*.example.com");

		const changeCommand = send.mock.calls[1]?.[0] as HasInput;
		expect(changeCommand.input.ChangeBatch.Changes).toEqual([
			{ Action: "DELETE", ResourceRecordSet: existingSet },
		]);
	});

	it("throws when the record no longer exists", async () => {
		send.mockResolvedValueOnce({ ResourceRecordSets: [] });

		await expect(
			route53Client.deleteRecord(config, "Z123", "A:gone.example.com"),
		).rejects.toThrow("not found");
	});

	it("throws for a malformed record id", async () => {
		await expect(
			route53Client.deleteRecord(config, "Z123", "not-a-valid-id"),
		).rejects.toThrow("Invalid Route53 record id");
	});
});

describe("route53Client.testConnection", () => {
	it("resolves when ListHostedZones succeeds", async () => {
		send.mockResolvedValueOnce({ HostedZones: [] });
		await expect(route53Client.testConnection(config)).resolves.toBeUndefined();
	});

	it("propagates SDK errors", async () => {
		send.mockRejectedValueOnce(new Error("InvalidClientTokenId"));
		await expect(route53Client.testConnection(config)).rejects.toThrow(
			"InvalidClientTokenId",
		);
	});
});

describe("route53Client.listZones servable flag", () => {
	it("marks private hosted zones as not servable", async () => {
		send.mockResolvedValueOnce({
			HostedZones: [
				{
					Id: "/hostedzone/Z1",
					Name: "public.com.",
					Config: { PrivateZone: false },
				},
				{
					Id: "/hostedzone/Z2",
					Name: "internal.com.",
					Config: { PrivateZone: true },
				},
			],
			IsTruncated: false,
		});

		const zones = await route53Client.listZones(config);

		expect(zones[0]).not.toHaveProperty("servable");
		expect(zones[1]).toEqual({
			id: "Z2",
			name: "internal.com",
			servable: false,
		});
	});
});

describe("route53Client.findRecordsByName", () => {
	it("starts at the name and stops at the first different name", async () => {
		send.mockResolvedValueOnce({
			ResourceRecordSets: [
				{
					Name: "app.example.com.",
					Type: "A",
					TTL: 60,
					ResourceRecords: [{ Value: "1.2.3.4" }, { Value: "5.6.7.8" }],
				},
				{
					Name: "app.example.com.",
					Type: "AAAA",
					TTL: 60,
					ResourceRecords: [{ Value: "::1" }],
				},
				{
					Name: "other.example.com.",
					Type: "A",
					TTL: 60,
					ResourceRecords: [{ Value: "9.9.9.9" }],
				},
			],
			IsTruncated: true,
			NextRecordName: "zzz.example.com.",
			NextRecordType: "A",
		});

		const records = await route53Client.findRecordsByName(
			config,
			"Z123",
			"App.Example.com.",
		);

		expect(send).toHaveBeenCalledTimes(1);
		const input = (send.mock.calls[0]?.[0] as HasInput).input;
		expect(input).toMatchObject({
			HostedZoneId: "Z123",
			StartRecordName: "app.example.com.",
		});
		expect(input.StartRecordType).toBeUndefined();
		expect(records).toEqual([
			{
				id: "A:app.example.com",
				type: "A",
				name: "app.example.com",
				content: "1.2.3.4\n5.6.7.8",
				ttl: 60,
			},
			{
				id: "AAAA:app.example.com",
				type: "AAAA",
				name: "app.example.com",
				content: "::1",
				ttl: 60,
			},
		]);
	});

	it("returns nothing when the first set is already another name", async () => {
		send.mockResolvedValueOnce({
			ResourceRecordSets: [
				{
					Name: "b.example.com.",
					Type: "A",
					TTL: 60,
					ResourceRecords: [{ Value: "1.1.1.1" }],
				},
			],
			IsTruncated: true,
			NextRecordName: "c.example.com.",
		});

		const records = await route53Client.findRecordsByName(
			config,
			"Z123",
			"a.example.com",
		);

		expect(records).toEqual([]);
		expect(send).toHaveBeenCalledTimes(1);
	});

	it("follows truncation, identifier included, while the name still matches", async () => {
		const weighted = (id: string, value: string) => ({
			Name: "app.example.com.",
			Type: "A",
			SetIdentifier: id,
			Weight: 50,
			TTL: 60,
			ResourceRecords: [{ Value: value }],
		});
		send
			.mockResolvedValueOnce({
				ResourceRecordSets: [weighted("blue", "1.1.1.1")],
				IsTruncated: true,
				NextRecordName: "app.example.com.",
				NextRecordType: "A",
				NextRecordIdentifier: "green",
			})
			.mockResolvedValueOnce({
				ResourceRecordSets: [weighted("green", "2.2.2.2")],
				IsTruncated: false,
			});

		const records = await route53Client.findRecordsByName(
			config,
			"Z123",
			"app.example.com",
		);

		expect(send).toHaveBeenCalledTimes(2);
		expect((send.mock.calls[1]?.[0] as HasInput).input).toMatchObject({
			StartRecordName: "app.example.com.",
			StartRecordType: "A",
			StartRecordIdentifier: "green",
		});
		expect(records).toHaveLength(2);
		expect(records.every((r) => r.kind === "routing-policy")).toBe(true);
		expect(records.map((r) => r.content)).toEqual(["1.1.1.1", "2.2.2.2"]);
	});

	it("reports alias sets with their target as content", async () => {
		send.mockResolvedValueOnce({
			ResourceRecordSets: [
				{
					Name: "example.com.",
					Type: "A",
					AliasTarget: {
						HostedZoneId: "Z2FDTNDATAQYW2",
						DNSName: "d111.cloudfront.net.",
						EvaluateTargetHealth: false,
					},
				},
				{
					Name: "example.com.",
					Type: "NS",
					TTL: 172800,
					ResourceRecords: [{ Value: "ns-1.awsdns-00.com." }],
				},
			],
			IsTruncated: false,
		});

		const records = await route53Client.findRecordsByName(
			config,
			"Z123",
			"example.com",
		);

		expect(records[0]).toMatchObject({
			id: "A:example.com",
			type: "A",
			name: "example.com",
			content: "d111.cloudfront.net.",
			kind: "alias",
		});
		expect(records[1]).toMatchObject({ type: "NS" });
		expect(records[1]).not.toHaveProperty("kind");
	});

	it("starts wildcard lookups from the escaped name and decodes the result", async () => {
		send.mockResolvedValueOnce({
			ResourceRecordSets: [
				{
					Name: "\\052.example.com.",
					Type: "CNAME",
					TTL: 300,
					ResourceRecords: [{ Value: "lb.example.net" }],
				},
			],
			IsTruncated: false,
		});

		const records = await route53Client.findRecordsByName(
			config,
			"Z123",
			"*.example.com",
		);

		expect((send.mock.calls[0]?.[0] as HasInput).input.StartRecordName).toBe(
			"\\052.example.com.",
		);
		expect(records).toEqual([
			{
				id: "CNAME:*.example.com",
				type: "CNAME",
				name: "*.example.com",
				content: "lb.example.net",
				ttl: 300,
			},
		]);
	});
});
