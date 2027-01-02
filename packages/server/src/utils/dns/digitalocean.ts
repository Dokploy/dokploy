import type { digitaloceanDnsConfigSchema } from "@dokploy/server/db/schema";
import type { z } from "zod";
import { type DnsClient, dnsFetch } from "./types";

type DigitalOceanConfig = z.infer<typeof digitaloceanDnsConfigSchema>;

interface DigitalOceanRecord {
	id: number;
	type: string;
	name: string;
	data: string;
	ttl: number;
	priority: number | null;
	weight: number | null;
	port: number | null;
	flags: number | null;
	tag: string | null;
}

const doFetch = async <T>(
	config: DigitalOceanConfig,
	path: string,
	method = "GET",
	body?: unknown,
): Promise<T> => {
	const response = await dnsFetch(`https://api.digitalocean.com/v2${path}`, {
		method,
		headers: {
			Authorization: `Bearer ${config.apiToken}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(body),
	});
	if (response.status === 204) return undefined as T;
	const result = await response.json();
	if (!response.ok) {
		throw new Error(
			`DigitalOcean: ${result.message ?? `request failed (status ${response.status})`}`,
		);
	}
	return result;
};

const listAll = async <T>(
	config: DigitalOceanConfig,
	path: string,
	key: "domains" | "domain_records",
): Promise<T[]> => {
	const items: T[] = [];
	let page = 1;
	while (page) {
		const body = await doFetch<any>(
			config,
			`${path}?per_page=200&page=${page}`,
		);
		items.push(...body[key]);
		page = body.links?.pages?.next ? page + 1 : 0;
	}
	return items;
};

const toSubdomain = (name: string, zone: string) => {
	if (name === zone) return "@";
	return name.endsWith(`.${zone}`) ? name.slice(0, -zone.length - 1) : name;
};

const toContent = (record: DigitalOceanRecord, zone: string) => {
	const data = record.data === "@" ? zone : record.data;
	switch (record.type) {
		case "MX":
			return `${record.priority} ${data}`;
		case "SRV":
			return `${record.priority} ${record.weight} ${record.port} ${data}`;
		case "CAA":
			return `${record.flags} ${record.tag} "${data}"`;
		default:
			return data;
	}
};

const toData = (type: string, content: string) => {
	const parts = content.trim().split(/\s+/);
	const host = `${parts.at(-1)}`.replace(/\.?$/, ".");
	switch (type) {
		case "CNAME":
		case "NS":
			return { data: host };
		case "MX":
			return {
				priority: parts.length > 1 ? Number(parts[0]) : 10,
				data: host,
			};
		case "SRV":
			return {
				priority: Number(parts[0]),
				weight: Number(parts[1]),
				port: Number(parts[2]),
				data: host,
			};
		case "CAA": {
			const value = parts.slice(2).join(" ").replace(/"/g, "");
			return {
				flags: Number(parts[0]),
				tag: parts[1],
				data: /^[\w.-]+$/.test(value) ? value.replace(/\.?$/, ".") : value,
			};
		}
		default:
			return { data: content };
	}
};

export const digitaloceanClient: DnsClient<DigitalOceanConfig> = {
	async listZones(config) {
		const domains = await listAll<{ name: string }>(
			config,
			"/domains",
			"domains",
		);
		return domains.map(({ name }) => ({ id: name, name }));
	},

	async listRecords(config, zoneId) {
		const records = await listAll<DigitalOceanRecord>(
			config,
			`/domains/${zoneId}/records`,
			"domain_records",
		);
		return records.map((record) => ({
			id: String(record.id),
			type: record.type,
			name: record.name === "@" ? zoneId : `${record.name}.${zoneId}`,
			content: toContent(record, zoneId),
			ttl: record.ttl,
		}));
	},

	async upsertRecord(config, { zoneId, type, name, content, ttl }) {
		const existing = (await this.listRecords(config, zoneId)).find(
			(record) =>
				record.type === type &&
				record.name === name &&
				record.content === content,
		);
		if (existing) {
			return await this.updateRecord(config, zoneId, existing.id, {
				type,
				name,
				content,
				ttl,
			});
		}
		const { domain_record } = await doFetch<{
			domain_record: DigitalOceanRecord;
		}>(config, `/domains/${zoneId}/records`, "POST", {
			type,
			name: toSubdomain(name, zoneId),
			ttl,
			...toData(type, content),
		});
		return { id: String(domain_record.id) };
	},

	async updateRecord(config, zoneId, recordId, { type, name, content, ttl }) {
		const path = `/domains/${zoneId}/records/${recordId}`;
		const { domain_record } = await doFetch<{
			domain_record: DigitalOceanRecord;
		}>(config, path);
		if (domain_record.type !== type) {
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
		await doFetch(config, path, "PUT", {
			type,
			name: toSubdomain(name, zoneId),
			ttl,
			...toData(type, content),
		});
		return { id: recordId };
	},

	async deleteRecord(config, zoneId, recordId) {
		await doFetch(config, `/domains/${zoneId}/records/${recordId}`, "DELETE");
	},

	async testConnection(config) {
		await doFetch(config, "/domains?per_page=1");
	},
};
