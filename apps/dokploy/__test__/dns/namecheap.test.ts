import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetch = vi.fn();
global.fetch = mockFetch as typeof fetch;

import { namecheapClient } from "@dokploy/server/utils/dns/namecheap";

const reply = (result: string, status = "OK") =>
	mockFetch.mockResolvedValueOnce({
		status: 200,
		text: async () =>
			`<?xml version="1.0" encoding="utf-8"?><ApiResponse Status="${status}" xmlns="http://api.namecheap.com/xml.response">${result}</ApiResponse>`,
	});

const hosts = (items: string, emailType = "NONE") =>
	reply(
		`<Errors /><CommandResponse><DomainDNSGetHostsResult Domain="example.co.uk" EmailType="${emailType}" IsUsingOurDNS="true">${items}</DomainDNSGetHostsResult></CommandResponse>`,
	);

const saved = (isSuccess = "true") =>
	reply(
		`<Errors /><CommandResponse><DomainDNSSetHostsResult Domain="example.co.uk" IsSuccess="${isSuccess}" /></CommandResponse>`,
	);

const params = (index: number) =>
	Object.fromEntries(mockFetch.mock.calls[index]?.[1].body);

const WWW =
	'<host HostId="1" Name="www" Type="A" Address="1.1.1.1" MXPref="10" TTL="1799" />';
const TXT =
	'<host HostId="2" Name="@" Type="TXT" Address=" a=&quot;1&quot; &amp; b&#61;2 &gt; " MXPref="10" TTL="300" />';
const MX =
	'<host HostId="3" Name="@" Type="MX" Address="mail.example.co.uk." MXPref="5" TTL="1799" />';

const config = {
	providerType: "namecheap" as const,
	apiUser: "user",
	apiKey: "key",
	clientIp: "203.0.113.10",
};
const zoneId = "example.co.uk";
const record = {
	type: "A" as const,
	name: "app.example.co.uk",
	content: "2.2.2.2",
};

beforeEach(() => {
	mockFetch.mockReset();
});

describe("namecheapClient", () => {
	it("lists only the domains that use Namecheap's DNS", async () => {
		reply(
			'<Errors /><CommandResponse><DomainGetListResult><Domain Name="a.com" IsOurDNS="true" /><Domain Name="b.com" IsOurDNS="false" /></DomainGetListResult></CommandResponse>',
		);

		expect(await namecheapClient.listZones(config)).toEqual([
			{ id: "a.com", name: "a.com" },
		]);
	});

	it("lists records with full names and decoded values", async () => {
		hosts(WWW + TXT + MX);

		const records = await namecheapClient.listRecords(config, zoneId);

		expect(records.map(({ name, content }) => [name, content])).toEqual([
			["www.example.co.uk", "1.1.1.1"],
			["example.co.uk", ' a="1" & b=2 > '],
			["example.co.uk", "5 mail.example.co.uk."],
		]);
	});

	it("writes back every existing record when one is added", async () => {
		hosts(WWW + TXT, "FWD");
		saved();

		await namecheapClient.upsertRecord(config, { ...record, zoneId });

		expect(params(1)).toMatchObject({
			Command: "namecheap.domains.dns.setHosts",
			SLD: "example",
			TLD: "co.uk",
			EmailType: "FWD",
			HostName1: "www",
			Address1: "1.1.1.1",
			TTL1: "1799",
			RecordType2: "TXT",
			Address2: ' a="1" & b=2 > ',
			TTL2: "300",
			HostName3: "app",
			RecordType3: "A",
			Address3: "2.2.2.2",
		});
	});

	it("switches an unused mail setting to MX when an MX record is added", async () => {
		hosts("");
		saved();

		await namecheapClient.upsertRecord(config, {
			...record,
			zoneId,
			type: "MX",
			content: "5 mail.example.co.uk",
		});

		expect(params(1)).toMatchObject({
			EmailType: "MX",
			Address1: "mail.example.co.uk",
			MXPref1: "5",
		});
	});

	it("does not replace another mail setting", async () => {
		hosts(WWW, "FWD");

		await expect(
			namecheapClient.upsertRecord(config, {
				...record,
				zoneId,
				type: "MX",
				content: "5 mail.example.co.uk",
			}),
		).rejects.toThrow("Custom MX");
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});

	it("replaces only the edited record", async () => {
		hosts(WWW + MX, "MX");
		saved();

		const result = await namecheapClient.updateRecord(
			config,
			zoneId,
			"www/A/1.1.1.1",
			record,
		);

		expect(result).toEqual({ id: "app/A/2.2.2.2" });
		expect(params(1)).toMatchObject({
			EmailType: "MX",
			HostName1: "app",
			RecordType2: "MX",
			MXPref2: "5",
		});
		expect(params(1)).not.toHaveProperty("HostName3");
	});

	it("never writes when the record is gone or the zone cannot be read", async () => {
		hosts(WWW);
		await expect(
			namecheapClient.deleteRecord(config, zoneId, "old/A/1.1.1.1"),
		).rejects.toThrow("no longer exists");

		reply("<Errors /><CommandResponse />");
		await expect(
			namecheapClient.upsertRecord(config, { ...record, zoneId }),
		).rejects.toThrow("could not read");

		expect(mockFetch).toHaveBeenCalledTimes(2);
	});

	it("runs concurrent changes one after another", async () => {
		hosts("");
		saved();
		hosts(WWW);
		saved();

		await Promise.all([
			namecheapClient.upsertRecord(config, { ...record, zoneId }),
			namecheapClient.upsertRecord(config, { ...record, zoneId }),
		]);

		expect([0, 1, 2, 3].map((index) => params(index).Command)).toEqual([
			"namecheap.domains.dns.getHosts",
			"namecheap.domains.dns.setHosts",
			"namecheap.domains.dns.getHosts",
			"namecheap.domains.dns.setHosts",
		]);
	});

	it("surfaces API errors and unapplied changes", async () => {
		reply(
			'<Errors><Error Number="1011150">Invalid request IP</Error></Errors>',
			"ERROR",
		);
		await expect(namecheapClient.testConnection(config)).rejects.toThrow(
			"Namecheap: Invalid request IP",
		);

		hosts(WWW);
		saved("false");
		await expect(
			namecheapClient.deleteRecord(config, zoneId, "www/A/1.1.1.1"),
		).rejects.toThrow("were not applied");
	});
});
