import type { parspackDnsConfigSchema } from "@dokploy/server/db/schema";
import type { z } from "zod";
import { type DnsClient, dnsFetch } from "./types";

type ParspackConfig = z.infer<typeof parspackDnsConfigSchema>;

interface ParspackValue {
	content: string;
	priority?: number;
	weight?: number;
	port?: number;
	flags?: number;
	tag?: string;
}

interface ParspackRecordSet {
	host: string;
	zone: string;
	type: string;
	ttl: number;
	proxy: string;
	load_balance_id?: string;
	records: ParspackValue[];
}

const ppFetch = async <T>(
	config: ParspackConfig,
	path: string,
	method = "GET",
	body?: unknown,
): Promise<T> => {
	const response = await dnsFetch(
		`https://my.parspack.com/cdnapi/external/api/${path}`,
		{
			method,
			headers: {
				Authorization: `Bearer ${config.apiToken}`,
				Accept: "application/json",
				"Content-Type": "application/json",
			},
			body: JSON.stringify(body),
		},
	);
	const result = await response.json();
	if (!response.ok || !result.success) {
		throw new Error(
			`Parspack: ${result.message ?? `request failed (status ${response.status})`}`,
		);
	}
	return result.data;
};

const listSets = (config: ParspackConfig, zoneId: string) =>
	ppFetch<ParspackRecordSet[]>(config, `v2/zones/${zoneId}/dns-records`);

const toSubdomain = (name: string, zone: string) => {
	if (name === zone) return "@";
	return name.endsWith(`.${zone}`) ? name.slice(0, -zone.length - 1) : name;
};

const toContent = (type: string, value: ParspackValue) => {
	switch (type) {
		case "MX":
			return `${value.priority} ${value.content}`;
		case "SRV":
			return `${value.priority} ${value.weight} ${value.port} ${value.content}`;
		case "CAA":
			return `${value.flags} ${value.tag} ${value.content}`;
		default:
			return value.content;
	}
};

const toValue = (type: string, content: string): ParspackValue => {
	const parts = content.trim().split(/\s+/);
	switch (type) {
		case "MX":
			return {
				priority: parts.length > 1 ? Number(parts[0]) : 10,
				content: `${parts.at(-1)}`,
			};
		case "SRV":
			return {
				priority: Number(parts[0]),
				weight: Number(parts[1]),
				port: Number(parts[2]),
				content: `${parts[3]}`,
			};
		case "CAA":
			return {
				flags: Number(parts[0]),
				tag: parts[1],
				content: parts.slice(2).join(" "),
			};
		default:
			return { content };
	}
};

const buildId = (host: string, type: string, value: ParspackValue) =>
	`${host}/${type}/${toContent(type, value)}`;

const findRecord = async (
	config: ParspackConfig,
	zoneId: string,
	recordId: string,
) => {
	for (const set of await listSets(config, zoneId)) {
		const value = set.records.find(
			(item) => buildId(set.host, set.type, item) === recordId,
		);
		if (value) return { set, value };
	}
	throw new Error("Parspack: the record no longer exists");
};

export const parspackClient: DnsClient<ParspackConfig> = {
	async listZones(config) {
		const zones = await ppFetch<{ uuid: string; target_domain: string }[]>(
			config,
			"v1/zones",
		);
		return zones.map((zone) => ({ id: zone.uuid, name: zone.target_domain }));
	},

	async listRecords(config, zoneId) {
		const sets = await listSets(config, zoneId);
		return sets.flatMap(({ host, zone, type, ttl, records }) =>
			records.map((value) => ({
				id: buildId(host, type, value),
				type,
				name: host === "@" ? zone : `${host}.${zone}`,
				content: toContent(type, value),
				ttl,
			})),
		);
	},

	async upsertRecord(config, { zoneId, type, name, content, ttl }) {
		const zones = await this.listZones(config);
		const zone = zones.find(({ id }) => id === zoneId)?.name ?? "";
		const host = toSubdomain(name, zone);
		const value = toValue(type, content);
		const id = buildId(host, type, value);
		const set = (await listSets(config, zoneId)).find(
			(item) => item.host === host && item.type === type,
		);
		if (!set?.records.some((item) => buildId(host, type, item) === id)) {
			await ppFetch(config, `v2/zones/${zoneId}/dns-records`, "POST", {
				host,
				type,
				ttl: ttl ?? set?.ttl ?? 3600,
				proxy: set?.proxy ?? "direct",
				load_balance_id: set?.load_balance_id,
				record: value,
			});
		}
		return { id };
	},

	async updateRecord(config, zoneId, recordId, { type, name, content, ttl }) {
		const { set, value } = await findRecord(config, zoneId, recordId);
		const { host } = set;
		if (toSubdomain(name, set.zone) !== host || type !== set.type) {
			const created = await this.upsertRecord(config, {
				zoneId,
				type,
				name,
				content,
				ttl,
			});
			await this.deleteRecord(config, zoneId, recordId);
			return created;
		}
		const updated = { ...value, ...toValue(type, content) };
		await ppFetch(config, `v2/zones/${zoneId}/dns-records`, "PUT", {
			host,
			type,
			ttl: ttl ?? set.ttl,
			proxy: set.proxy,
			load_balance_id: set.load_balance_id,
			records: set.records.map((item) => (item === value ? updated : item)),
		});
		return { id: buildId(host, type, updated) };
	},

	async deleteRecord(config, zoneId, recordId) {
		const { set, value } = await findRecord(config, zoneId, recordId);
		await ppFetch(config, `v2/zones/${zoneId}/dns-records`, "DELETE", {
			host: set.host,
			type: set.type,
			record: { content: value.content },
		});
	},

	async testConnection(config) {
		await ppFetch(config, "v1/zones");
	},
};
