import { setTimeout } from "node:timers/promises";
import type { hetznerDnsConfigSchema } from "@dokploy/server/db/schema";
import type { z } from "zod";
import { type DnsClient, dnsFetch } from "./types";

type HetznerConfig = z.infer<typeof hetznerDnsConfigSchema>;

interface HetznerAction {
	id: number;
	status: "running" | "success" | "error";
	error?: { message: string } | null;
}

interface HetznerRRSet {
	id: string;
	name: string;
	type: string;
	ttl: number | null;
	records: { value: string }[];
}

const HETZNER_API = "https://api.hetzner.cloud/v1";

const hzFetch = async <T>(
	config: HetznerConfig,
	path: string,
	init: RequestInit = {},
): Promise<T> => {
	const response = await dnsFetch(`${HETZNER_API}${path}`, {
		...init,
		headers: {
			Authorization: `Bearer ${config.apiToken}`,
			"Content-Type": "application/json",
		},
	});
	const body = await response.json();
	if (!response.ok) {
		throw new Error(
			`Hetzner: ${body.error?.message ?? `request failed (status ${response.status})`}`,
		);
	}
	return body;
};

const hzWrite = async (
	config: HetznerConfig,
	method: "POST" | "DELETE",
	path: string,
	body?: unknown,
) => {
	let { action } = await hzFetch<{ action: HetznerAction }>(config, path, {
		method,
		body: JSON.stringify(body),
	});
	for (let i = 0; i < 60 && action.status === "running"; i++) {
		await setTimeout(500);
		({ action } = await hzFetch<{ action: HetznerAction }>(
			config,
			`/actions/${action.id}`,
		));
	}
	if (action.status !== "success") {
		throw new Error(
			`Hetzner: ${action.error?.message ?? "the change did not finish in time"}`,
		);
	}
};

const listAll = async <T>(
	config: HetznerConfig,
	path: string,
	key: "zones" | "rrsets",
): Promise<T[]> => {
	const items: T[] = [];
	let page = 1;
	while (page) {
		const body = await hzFetch<any>(config, `${path}?per_page=50&page=${page}`);
		items.push(...body[key]);
		page = body.meta.pagination.next_page;
	}
	return items;
};

const toSubdomain = (name: string, zone: string) => {
	if (name === zone) return "@";
	return name.endsWith(`.${zone}`) ? name.slice(0, -zone.length - 1) : name;
};

const toValues = (type: string, content: string) => {
	const lines = content
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
	if (["CNAME", "MX", "NS", "SRV", "PTR"].includes(type)) {
		return lines.map((line) => line.replace(/\.?$/, "."));
	}
	if (type !== "TXT") return lines;
	return lines.map((line) =>
		(line.match(/.{1,255}/g) ?? [])
			.map((chunk) => `"${chunk.replace(/["\\]/g, "\\$&")}"`)
			.join(" "),
	);
};

const toContent = (type: string, value: string) =>
	type === "TXT"
		? [...value.matchAll(/"((?:\\.|[^"\\])*)"/g)]
				.map(([, chunk = ""]) => chunk.replace(/\\(.)/g, "$1"))
				.join("")
		: value;

export const hetznerClient: DnsClient<HetznerConfig> = {
	async listZones(config) {
		const zones = await listAll<{ name: string; mode: string }>(
			config,
			"/zones",
			"zones",
		);
		return zones
			.filter((zone) => zone.mode === "primary")
			.map((zone) => ({ id: zone.name, name: zone.name }));
	},

	async listRecords(config, zoneId) {
		const rrsets = await listAll<HetznerRRSet>(
			config,
			`/zones/${zoneId}/rrsets`,
			"rrsets",
		);
		return rrsets.map((rrset) => ({
			id: rrset.id,
			type: rrset.type,
			name: rrset.name === "@" ? zoneId : `${rrset.name}.${zoneId}`,
			content: rrset.records
				.map((record) => toContent(rrset.type, record.value))
				.join("\n"),
			ttl: rrset.ttl ?? 1,
		}));
	},

	async upsertRecord(config, record) {
		const name = toSubdomain(record.name, record.zoneId);
		const id = `${name}/${record.type}`;
		const query = new URLSearchParams({ name, type: record.type });
		const { rrsets } = await hzFetch<{ rrsets: HetznerRRSet[] }>(
			config,
			`/zones/${record.zoneId}/rrsets?${query}`,
		);
		const existing = rrsets[0]?.records.map(({ value }) => value) ?? [];
		const records = toValues(record.type, record.content)
			.filter((value) => !existing.includes(value))
			.map((value) => ({ value }));
		if (records.length) {
			await hzWrite(
				config,
				"POST",
				`/zones/${record.zoneId}/rrsets/${id}/actions/add_records`,
				{ ttl: record.ttl, records },
			);
		}
		return { id };
	},

	async updateRecord(config, zoneId, recordId, record) {
		const name = toSubdomain(record.name, zoneId);
		const id = `${name}/${record.type}`;
		const ttl = record.ttl ?? null;
		const records = toValues(record.type, record.content).map((value) => ({
			value,
		}));
		const rrsets = `/zones/${zoneId}/rrsets`;

		if (id === recordId) {
			await hzWrite(config, "POST", `${rrsets}/${id}/actions/set_records`, {
				records,
			});
			await hzWrite(config, "POST", `${rrsets}/${id}/actions/change_ttl`, {
				ttl,
			});
			return { id };
		}

		await hzWrite(config, "POST", rrsets, {
			name,
			type: record.type,
			ttl,
			records,
		});
		await hzWrite(config, "DELETE", `${rrsets}/${recordId}`);
		return { id };
	},

	async deleteRecord(config, zoneId, recordId) {
		await hzWrite(config, "DELETE", `/zones/${zoneId}/rrsets/${recordId}`);
	},

	async testConnection(config) {
		await hzFetch(config, "/zones?per_page=1");
	},
};
