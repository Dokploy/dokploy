import { createHash } from "node:crypto";
import type { parspackDnsConfigSchema } from "@dokploy/server/db/schema";
import type { z } from "zod";
import { parspackRecordTypes, parspackTtls } from "./parspack-options";
import { type DnsClient, type DnsRecordInput, dnsFetch } from "./types";

type Config = z.infer<typeof parspackDnsConfigSchema>;
interface Zone {
	uuid: string;
	target_domain: string;
}

interface Value {
	content: string;
	priority?: number | string | null;
	weight?: number | string | null;
	port?: number | string | null;
	flags?: number | string | null;
	tag?: string | null;
	disabled?: boolean;
}

interface RecordSet {
	host: string;
	zone: string;
	type: string;
	ttl: number;
	proxy: string | null;
	load_balance_id?: string | null;
	records: Value[];
}

const request = async <T>(
	config: Config,
	path: string,
	method = "GET",
	payload?: unknown,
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
			body: JSON.stringify(payload),
		},
	);
	const body = await response.json().catch(() => null);
	if (!response.ok || body?.success !== true) {
		throw new Error(
			`Parspack: ${body?.message ?? "DNS request failed"} (HTTP ${response.status})`,
		);
	}
	return body.data;
};

const recordsPath = (zoneId: string) =>
	`v2/zones/${encodeURIComponent(zoneId)}/dns-records`;
const getSets = (config: Config, zoneId: string) =>
	request<RecordSet[]>(config, recordsPath(zoneId));
const listZones = async (config: Config) =>
	(await request<Zone[]>(config, "v1/zones")).map(
		({ uuid, target_domain }) => ({ id: uuid, name: target_domain }),
	);

const formatValue = (type: string, value: Value) => {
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

const assertSupportedType = (type: string) => {
	if (!(parspackRecordTypes as readonly string[]).includes(type)) {
		throw new Error(`Parspack: unsupported record type ${type}`);
	}
};

const parseValue = (type: DnsRecordInput["type"], content: string): Value => {
	assertSupportedType(type);
	const fields = content.trim();
	switch (type) {
		case "MX": {
			const match = /^(\d+)\s+(\S+)$/.exec(fields);
			if (!match)
				throw new Error("Parspack: expected MX priority and mail server");
			return { priority: Number(match[1]), content: match[2]! };
		}
		case "SRV": {
			const match = /^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)$/.exec(fields);
			if (!match)
				throw new Error(
					"Parspack: expected SRV priority, weight, port and target",
				);
			return {
				priority: Number(match[1]),
				weight: Number(match[2]),
				port: Number(match[3]),
				content: match[4]!,
			};
		}
		case "CAA": {
			const match = /^0\s+(issue|issuewild|iodef)\s+(.+)$/.exec(fields);
			if (!match)
				throw new Error("Parspack: expected CAA flags (0), tag and value");
			return { flags: 0, tag: match[1], content: match[2]! };
		}
		default:
			return { content };
	}
};

const relativeHost = (name: string, zoneName: string) => {
	const host = name.trim().toLowerCase().replace(/\.$/, "");
	const zone = zoneName.toLowerCase().replace(/\.$/, "");
	if (host === zone || host === "@") return "@";
	return host.endsWith(`.${zone}`) ? host.slice(0, -(zone.length + 1)) : host;
};

// Parspack returns no record IDs. Include the structured value so MX records with different priorities remain distinct.
const recordId = (host: string, type: string, value: Value) => {
	const content = ["CNAME", "MX", "NS", "SRV"].includes(type)
		? value.content.toLowerCase().replace(/\.$/, "")
		: value.content;
	return createHash("sha256")
		.update(
			JSON.stringify([
				host.toLowerCase(),
				type,
				formatValue(type, { ...value, content }),
			]),
		)
		.digest("hex");
};

const findRecord = (sets: RecordSet[], id: string) => {
	for (const set of sets) {
		const value = set.records.find(
			(item) => recordId(set.host, set.type, item) === id,
		);
		if (value) return { set, value };
	}
	throw new Error(
		"Parspack: record changed or no longer exists. Refresh the record list.",
	);
};

const settings = (
	host: string,
	type: string,
	ttl?: number,
	set?: RecordSet,
) => {
	const seconds = ttl ?? set?.ttl ?? 3600;
	if (!parspackTtls.includes(seconds))
		throw new Error("Parspack: unsupported TTL");
	return {
		host,
		type,
		ttl: seconds,
		proxy: set?.proxy ?? "direct",
		load_balance_id: set?.load_balance_id ?? undefined,
	};
};

// PUT rewrites every value in a set. Serialize read-modify-write operations issued by this server.
const pendingWrites = new Map<string, Promise<unknown>>();
const withZoneWrite = async <T>(zoneId: string, write: () => Promise<T>) => {
	const previous = pendingWrites.get(zoneId) ?? Promise.resolve();
	const current = previous.then(write, write);
	pendingWrites.set(zoneId, current);
	try {
		return await current;
	} finally {
		if (pendingWrites.get(zoneId) === current) pendingWrites.delete(zoneId);
	}
};

export const parspackClient: DnsClient<Config> = {
	listZones,
	async testConnection(config) {
		await listZones(config);
	},
	async listRecords(config, zoneId) {
		return (await getSets(config, zoneId)).flatMap((set) =>
			set.records.map((value) => ({
				id: recordId(set.host, set.type, value),
				type: set.type,
				name: set.host === "@" ? set.zone : `${set.host}.${set.zone}`,
				content: formatValue(set.type, value),
				ttl: set.ttl,
			})),
		);
	},
	async upsertRecord(config, record) {
		return withZoneWrite(record.zoneId, async () => {
			const value = parseValue(record.type, record.content);
			const sets = await getSets(config, record.zoneId);
			const zone =
				sets[0]?.zone ??
				(await listZones(config)).find(({ id }) => id === record.zoneId)?.name;
			if (!zone) throw new Error("Parspack: zone not found");
			const host = relativeHost(record.name, zone);
			const set = sets.find(
				(group) =>
					group.host.toLowerCase() === host && group.type === record.type,
			);
			const fields = settings(host, record.type, record.ttl, set);
			const id = recordId(host, record.type, value);
			if (set?.records.some((item) => recordId(host, set.type, item) === id)) {
				if (set.ttl !== fields.ttl) {
					await request(config, recordsPath(record.zoneId), "PUT", {
						...fields,
						records: set.records,
					});
				}
			} else {
				await request(config, recordsPath(record.zoneId), "POST", {
					...fields,
					record: value,
				});
			}
			return { id };
		});
	},
	async updateRecord(config, zoneId, id, record) {
		return withZoneWrite(zoneId, async () => {
			const replacement = parseValue(record.type, record.content);
			const { set, value } = findRecord(await getSets(config, zoneId), id);
			if (
				set.host.toLowerCase() !== relativeHost(record.name, set.zone) ||
				set.type !== record.type
			) {
				throw new Error(
					"Parspack: the host and type of an existing record cannot be changed",
				);
			}
			const nextId = recordId(set.host, set.type, replacement);
			if (
				set.records.some(
					(item) =>
						item !== value && recordId(set.host, set.type, item) === nextId,
				)
			) {
				throw new Error("Parspack: this record value already exists");
			}
			await request(config, recordsPath(zoneId), "PUT", {
				...settings(set.host, set.type, record.ttl, set),
				records: set.records.map((item) =>
					item === value ? { ...value, ...replacement } : item,
				),
			});
			return { id: nextId };
		});
	},
	async deleteRecord(config, zoneId, id) {
		await withZoneWrite(zoneId, async () => {
			const { set, value } = findRecord(await getSets(config, zoneId), id);
			assertSupportedType(set.type);
			// DELETE can identify a single member only by its raw content, even for MX and SRV.
			if (
				set.records.filter((item) => item.content === value.content).length !==
				1
			) {
				throw new Error(
					"Parspack: multiple values have this content. Manage this record in the Parspack dashboard.",
				);
			}
			await request(config, recordsPath(zoneId), "DELETE", {
				host: set.host,
				type: set.type,
				record: { content: value.content },
			});
		});
	},
};
