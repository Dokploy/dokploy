import type { arvancloudDnsConfigSchema } from "@dokploy/server/db/schema";
import type { z } from "zod";
import { type DnsClient, dnsFetch } from "./types";

type ArvanCloudConfig = z.infer<typeof arvancloudDnsConfigSchema>;

interface ArvanCloudRecord {
	id: string;
	type: string;
	name: string;
	value: any;
	ttl: number;
	cloud: boolean;
	upstream_https: string;
	ip_filter_mode: unknown;
}

const arvanFetch = async <T>(
	config: ArvanCloudConfig,
	path: string,
	method = "GET",
	body?: unknown,
): Promise<T> => {
	const response = await dnsFetch(
		`https://napi.arvancloud.ir/cdn/4.0/domains${path}`,
		{
			method,
			headers: {
				Authorization: `Apikey ${config.apiToken}`,
				Accept: "application/json",
				"Content-Type": "application/json",
			},
			body: JSON.stringify(body),
		},
	);
	const result = await response.json().catch(() => ({}));
	if (!response.ok) {
		throw new Error(
			`ArvanCloud: ${result.message ?? `request failed (status ${response.status})`}`,
		);
	}
	return result;
};

const listAll = async <T>(config: ArvanCloudConfig, path: string) => {
	const items: T[] = [];
	let page = 1;
	let lastPage = 1;
	while (page <= lastPage) {
		const { data, meta } = await arvanFetch<{
			data: T[];
			meta: { last_page: number };
		}>(config, `${path}?per_page=100&page=${page}`);
		items.push(...data);
		lastPage = meta.last_page;
		page++;
	}
	return items;
};

const toSubdomain = (name: string, zone: string) => {
	if (name === zone) return "@";
	return name.endsWith(`.${zone}`) ? name.slice(0, -zone.length - 1) : name;
};

const toContent = ({ type, value }: ArvanCloudRecord) => {
	switch (type.toUpperCase()) {
		case "A":
		case "AAAA":
			return value.map((item: { ip: string }) => item.ip).join("\n");
		case "MX":
			return `${value.priority} ${value.host}`;
		case "SRV":
			return `${value.priority} ${value.weight} ${value.port} ${value.target}`;
		case "CAA":
			return `0 ${value.tag} "${value.value}"`;
		case "TXT":
			return value.text;
		case "PTR":
			return value.domain;
		default:
			return value.host ?? value.location ?? "";
	}
};

const toValue = (type: string, content: string, current?: any) => {
	const parts = content.trim().split(/\s+/);
	switch (type) {
		case "A":
		case "AAAA":
			return parts.map((ip) => ({
				...current?.find((item: { ip: string }) => item.ip === ip),
				ip,
			}));
		case "MX":
			return {
				priority: parts.length > 1 ? Number(parts[0]) : 10,
				host: parts.at(-1),
			};
		case "SRV":
			return {
				priority: Number(parts[0]),
				weight: Number(parts[1]),
				port: Number(parts[2]),
				target: parts[3],
			};
		case "CAA":
			return {
				tag: parts[1],
				value: parts.slice(2).join(" ").replace(/"/g, ""),
			};
		case "TXT":
			return { text: content };
		case "PTR":
			return { domain: content };
		default:
			return { ...current, host: content };
	}
};

export const arvancloudClient: DnsClient<ArvanCloudConfig> = {
	async listZones(config) {
		const domains = await listAll<{ name: string }>(config, "");
		return domains.map(({ name }) => ({ id: name, name }));
	},

	async listRecords(config, zoneId) {
		const records = await listAll<ArvanCloudRecord>(
			config,
			`/${zoneId}/dns-records`,
		);
		return records.map((record) => ({
			id: record.id,
			type: record.type.toUpperCase(),
			name: record.name === "@" ? zoneId : `${record.name}.${zoneId}`,
			content: toContent(record),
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
		if (existing) return { id: existing.id };
		const { data } = await arvanFetch<{ data: ArvanCloudRecord }>(
			config,
			`/${zoneId}/dns-records`,
			"POST",
			{
				type: type.toLowerCase(),
				name: toSubdomain(name, zoneId),
				value: toValue(type, content),
				ttl: ttl ?? 120,
			},
		);
		return { id: data.id };
	},

	async updateRecord(config, zoneId, recordId, { type, name, content, ttl }) {
		const records = await listAll<ArvanCloudRecord>(
			config,
			`/${zoneId}/dns-records`,
		);
		const current = records.find(({ id }) => id === recordId);
		if (current?.type.toUpperCase() !== type) {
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
		await arvanFetch(config, `/${zoneId}/dns-records/${recordId}`, "PUT", {
			type: current.type,
			name: toSubdomain(name, zoneId),
			value: toValue(type, content, current.value),
			ttl: ttl ?? current.ttl,
			cloud: current.cloud,
			upstream_https: current.upstream_https,
			ip_filter_mode: current.ip_filter_mode,
		});
		return { id: recordId };
	},

	async deleteRecord(config, zoneId, recordId) {
		await arvanFetch(config, `/${zoneId}/dns-records/${recordId}`, "DELETE");
	},

	async testConnection(config) {
		await arvanFetch(config, "?per_page=1");
	},
};
