import type { hostingerDnsConfigSchema } from "@dokploy/server/db/schema";
import type { z } from "zod";
import { type DnsClient, dnsFetch } from "./types";

type HostingerConfig = z.infer<typeof hostingerDnsConfigSchema>;

interface HostingerRecordSet {
	name: string;
	type: string;
	ttl: number;
	records: { content: string; is_disabled: boolean }[];
}

const hostingerFetch = async <T>(
	config: HostingerConfig,
	path: string,
	method = "GET",
	body?: unknown,
): Promise<T> => {
	const response = await dnsFetch(`https://developers.hostinger.com${path}`, {
		method,
		headers: {
			Authorization: `Bearer ${config.apiToken}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(body),
	});
	const result = await response.json();
	if (!response.ok) {
		throw new Error(
			`Hostinger: ${result.message ?? `request failed (status ${response.status})`}`,
		);
	}
	return result;
};

const toSubdomain = (name: string, zone: string) => {
	if (name === zone) return "@";
	return name.endsWith(`.${zone}`) ? name.slice(0, -zone.length - 1) : name;
};

const buildId = (name: string, type: string, content: string) =>
	`${name}/${type}/${content}`;

const parseId = (id: string) => {
	const [name, type, ...content] = id.split("/");
	return { name, type, content: content.join("/") };
};

export const hostingerClient: DnsClient<HostingerConfig> = {
	async listZones(config) {
		const domains = await hostingerFetch<
			{ domain: string | null; status: string }[]
		>(config, "/api/domains/v1/portfolio");
		return domains.flatMap(({ domain, status }) =>
			domain && status === "active" ? { id: domain, name: domain } : [],
		);
	},

	async listRecords(config, zoneId) {
		const sets = await hostingerFetch<HostingerRecordSet[]>(
			config,
			`/api/dns/v1/zones/${zoneId}`,
		);
		return sets.flatMap(({ name, type, ttl, records }) =>
			records
				.filter((record) => !record.is_disabled)
				.map(({ content }) => ({
					id: buildId(name, type, content),
					type,
					name: name === "@" ? zoneId : `${name}.${zoneId}`,
					content: type === "TXT" ? content.replace(/^"|"$|" "/g, "") : content,
					ttl,
				})),
		);
	},

	async upsertRecord(config, { zoneId, type, content, ttl, ...record }) {
		const name = toSubdomain(record.name, zoneId);
		await hostingerFetch(
			config,
			`/api/dns/v1/zones/${zoneId}/records`,
			"POST",
			{ name, type, content, ttl },
		);
		return { id: buildId(name, type, content) };
	},

	async updateRecord(config, zoneId, recordId, { type, content, ttl, name }) {
		const old = parseId(recordId);
		if (old.name !== toSubdomain(name, zoneId) || old.type !== type) {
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
		await hostingerFetch(
			config,
			`/api/dns/v1/zones/${zoneId}/records`,
			"PATCH",
			{ ...old, new_content: content, ttl },
		);
		return { id: buildId(old.name, type, content) };
	},

	async deleteRecord(config, zoneId, recordId) {
		await hostingerFetch(config, `/api/dns/v1/zones/${zoneId}`, "DELETE", {
			filters: [parseId(recordId)],
		});
	},

	async testConnection(config) {
		await hostingerFetch(config, "/api/domains/v1/portfolio");
	},
};
