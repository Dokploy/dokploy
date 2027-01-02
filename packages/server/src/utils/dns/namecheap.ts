import type { namecheapDnsConfigSchema } from "@dokploy/server/db/schema";
import { XMLParser } from "fast-xml-parser";
import type { z } from "zod";
import { type DnsClient, type DnsRecordInput, dnsFetch } from "./types";

type NamecheapConfig = z.infer<typeof namecheapDnsConfigSchema>;

interface NamecheapHost {
	Name: string;
	Type: string;
	Address: string;
	MXPref: string;
	TTL?: string;
}

const parser = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: "",
	trimValues: false,
	htmlEntities: true,
	parseTagValue: false,
	isArray: (name, _path, _isLeaf, isAttribute) =>
		!isAttribute && ["host", "Domain", "Error"].includes(name),
});

const ncFetch = async (
	config: NamecheapConfig,
	command: string,
	params: Record<string, string> = {},
) => {
	const response = await dnsFetch("https://api.namecheap.com/xml.response", {
		method: "POST",
		body: new URLSearchParams({
			ApiUser: config.apiUser,
			UserName: config.apiUser,
			ApiKey: config.apiKey,
			ClientIp: config.clientIp,
			Command: command,
			...params,
		}),
	});
	const { ApiResponse } = parser.parse(await response.text());
	if (ApiResponse?.Status !== "OK") {
		throw new Error(
			`Namecheap: ${ApiResponse?.Errors?.Error?.[0]["#text"] ?? `request failed (status ${response.status})`}`,
		);
	}
	return ApiResponse.CommandResponse;
};

const domainParams = (zone: string) => ({
	SLD: zone.slice(0, zone.indexOf(".")),
	TLD: zone.slice(zone.indexOf(".") + 1),
});

const getHosts = async (config: NamecheapConfig, zone: string) => {
	const { DomainDNSGetHostsResult: result } = await ncFetch(
		config,
		"namecheap.domains.dns.getHosts",
		domainParams(zone),
	);
	if (!result) throw new Error(`Namecheap: could not read ${zone}`);
	return {
		hosts: (result.host ?? []) as NamecheapHost[],
		emailType: result.EmailType as string,
	};
};

const toContent = (host: NamecheapHost) =>
	host.Type === "MX" ? `${host.MXPref} ${host.Address}` : host.Address;

const buildId = (host: NamecheapHost) =>
	`${host.Name}/${host.Type}/${toContent(host)}`;

const toHost = (
	{ type, name, content, ttl }: Omit<DnsRecordInput, "zoneId">,
	zone: string,
): NamecheapHost => {
	const [, priority, mailServer] = /^(\d+)\s+(\S+)$/.exec(content) ?? [];
	const isMx = type === "MX" && mailServer;
	return {
		Name:
			name === zone
				? "@"
				: name.endsWith(`.${zone}`)
					? name.slice(0, -zone.length - 1)
					: name,
		Type: type,
		Address: isMx ? mailServer : content,
		MXPref: (isMx && priority) || "10",
		...(ttl && { TTL: String(ttl) }),
	};
};

// setHosts replaces the whole zone, so concurrent changes would undo each other.
let pendingWrite: Promise<unknown> = Promise.resolve();

const changeHosts = (
	config: NamecheapConfig,
	zone: string,
	change: (hosts: NamecheapHost[]) => NamecheapHost[],
) => {
	const write = async () => {
		const current = await getHosts(config, zone);
		const hosts = change(current.hosts);
		const hasMx = hosts.some((host) => host.Type === "MX");
		// Namecheap silently drops the MX records under any other mail setting.
		if (hasMx && !["MX", "NONE", ""].includes(current.emailType)) {
			throw new Error(
				`Namecheap: set the Mail Settings of ${zone} to Custom MX to use MX records`,
			);
		}
		const params: Record<string, string> = {
			...domainParams(zone),
			EmailType: hasMx ? "MX" : current.emailType || "NONE",
		};
		hosts.forEach((host, index) => {
			params[`HostName${index + 1}`] = host.Name;
			params[`RecordType${index + 1}`] = host.Type;
			params[`Address${index + 1}`] = host.Address;
			params[`MXPref${index + 1}`] = host.MXPref;
			if (host.TTL) params[`TTL${index + 1}`] = host.TTL;
		});
		const { DomainDNSSetHostsResult: result } = await ncFetch(
			config,
			"namecheap.domains.dns.setHosts",
			params,
		);
		if (result?.IsSuccess !== "true") {
			throw new Error(`Namecheap: the changes to ${zone} were not applied`);
		}
	};
	const result = pendingWrite.then(write, write);
	pendingWrite = result;
	return result;
};

const replaceHost = (
	hosts: NamecheapHost[],
	recordId: string,
	replacement: NamecheapHost[],
) => {
	const index = hosts.findIndex((host) => buildId(host) === recordId);
	if (index === -1) throw new Error("Namecheap: the record no longer exists");
	return hosts.flatMap((host, i) => (i === index ? replacement : host));
};

export const namecheapClient: DnsClient<NamecheapConfig> = {
	async listZones(config) {
		const zones: { id: string; name: string }[] = [];
		let page = 1;
		while (page) {
			const { DomainGetListResult } = await ncFetch(
				config,
				"namecheap.domains.getList",
				{ PageSize: "100", Page: String(page) },
			);
			const domains = DomainGetListResult.Domain ?? [];
			for (const { Name, IsOurDNS } of domains) {
				if (IsOurDNS === "true") zones.push({ id: Name, name: Name });
			}
			page = domains.length === 100 ? page + 1 : 0;
		}
		return zones;
	},

	async listRecords(config, zoneId) {
		const { hosts } = await getHosts(config, zoneId);
		return hosts.map((host) => ({
			id: buildId(host),
			type: host.Type,
			name: host.Name === "@" ? zoneId : `${host.Name}.${zoneId}`,
			content: toContent(host),
			ttl: Number(host.TTL),
		}));
	},

	async upsertRecord(config, record) {
		const host = toHost(record, record.zoneId);
		const id = buildId(host);
		await changeHosts(config, record.zoneId, (hosts) => [
			...hosts.filter((item) => buildId(item) !== id),
			host,
		]);
		return { id };
	},

	async updateRecord(config, zoneId, recordId, record) {
		const host = toHost(record, zoneId);
		await changeHosts(config, zoneId, (hosts) =>
			replaceHost(hosts, recordId, [host]),
		);
		return { id: buildId(host) };
	},

	async deleteRecord(config, zoneId, recordId) {
		await changeHosts(config, zoneId, (hosts) =>
			replaceHost(hosts, recordId, []),
		);
	},

	async testConnection(config) {
		await ncFetch(config, "namecheap.domains.getList", { PageSize: "10" });
	},
};
