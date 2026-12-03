import type { hostingerDnsConfigSchema } from "@dokploy/server/db/schema";
import type { z } from "zod";
import { type DnsClient, dnsFetch } from "./types";

type HostingerConfig = z.infer<typeof hostingerDnsConfigSchema>;

const HOSTINGER_API = "https://developers.hostinger.com";
const DEFAULT_TTL = 14400;
const EDITABLE_TYPES = new Set([
	"A",
	"AAAA",
	"CNAME",
	"MX",
	"TXT",
	"SRV",
	"CAA",
]);
const HOSTNAME_CONTENT_TYPES = new Set(["CNAME", "MX", "NS", "SRV", "PTR"]);

const assertEditableType = (type: string) => {
	if (!EDITABLE_TYPES.has(type.toUpperCase())) {
		throw new Error(
			`Hostinger: ${type} records are not supported in Dokploy. Supported types: ${[...EDITABLE_TYPES].join(", ")} (ALIAS is Hostinger-managed at the apex)`,
		);
	}
};

interface HostingerDomain {
	id: number;
	domain: string | null;
	status: string;
	type?: string;
}

interface HostingerNameRecord {
	content: string;
	is_disabled?: boolean;
}

interface HostingerRecordSet {
	name?: string;
	type?: string;
	ttl?: number;
	records?: HostingerNameRecord[];
}

const stripTrailingDot = (value: string) =>
	value.endsWith(".") ? value.slice(0, -1) : value;

const normalizeFqdn = (name: string, zone: string) => {
	const trimmed = stripTrailingDot(name.trim().toLowerCase());
	if (!trimmed || trimmed === "@") {
		return zone.toLowerCase();
	}
	return trimmed;
};

const toRelativeName = (name: string, zone: string) => {
	const fqdn = normalizeFqdn(name, zone);
	const zoneName = zone.toLowerCase();
	if (fqdn === zoneName) {
		return "@";
	}
	const suffix = `.${zoneName}`;
	if (fqdn.endsWith(suffix)) {
		return fqdn.slice(0, -suffix.length);
	}
	return fqdn;
};

const toFqdn = (relative: string, zone: string) => {
	const name = relative.trim().toLowerCase();
	if (!name || name === "@") {
		return zone.toLowerCase();
	}
	return `${stripTrailingDot(name)}.${zone.toLowerCase()}`;
};

const buildRecordId = (type: string, name: string) =>
	`${type}:${stripTrailingDot(name)}`;

const parseRecordId = (id: string) => {
	const separatorIndex = id.indexOf(":");
	if (separatorIndex === -1) {
		throw new Error(`Invalid Hostinger record id: "${id}"`);
	}
	return {
		type: id.slice(0, separatorIndex),
		name: id.slice(separatorIndex + 1),
	};
};

const formatContent = (type: string, content: string) => {
	const value = content.trim();
	if (HOSTNAME_CONTENT_TYPES.has(type.toUpperCase())) {
		return stripTrailingDot(value);
	}
	return value;
};

const splitContents = (type: string, content: string) =>
	content
		.split("\n")
		.map((value) => value.trim())
		.filter(Boolean)
		.map((value) => formatContent(type, value));

const hostingerFetch = async <T>(
	config: HostingerConfig,
	path: string,
	init: RequestInit = {},
): Promise<T> => {
	const response = await dnsFetch(`${HOSTINGER_API}${path}`, {
		...init,
		headers: {
			Authorization: `Bearer ${config.apiToken}`,
			Accept: "application/json",
			...(init.body ? { "Content-Type": "application/json" } : undefined),
			...(init.headers ?? {}),
		},
	});

	const body = (await response.json().catch(() => null)) as
		| { message?: string; error?: { message?: string } }
		| T
		| null;

	if (!response.ok) {
		const message =
			body && typeof body === "object" && ("message" in body || "error" in body)
				? (body as { message?: string; error?: { message?: string } })
						.message ||
					(body as { error?: { message?: string } }).error?.message
				: undefined;
		throw new Error(
			`Hostinger: request to ${path} failed${
				message ? `: ${message}` : ` (status ${response.status})`
			}`,
		);
	}

	return body as T;
};

const listZoneSets = async (config: HostingerConfig, zoneId: string) =>
	await hostingerFetch<HostingerRecordSet[]>(
		config,
		`/api/dns/v1/zones/${encodeURIComponent(zoneId)}`,
	);

const findRecordSet = (
	sets: HostingerRecordSet[],
	type: string,
	relativeName: string,
) => {
	const wanted = relativeName.toLowerCase();
	return sets.find((set) => {
		if (set.type?.toUpperCase() !== type.toUpperCase()) {
			return false;
		}
		const setRelative = (set.name ?? "@").trim().toLowerCase() || "@";
		return setRelative === wanted;
	});
};

const assertNoDisabledValues = (
	set: HostingerRecordSet | undefined,
	type: string,
	name: string,
) => {
	if (set?.records?.some((entry) => entry.is_disabled)) {
		throw new Error(
			`Hostinger: the ${type} record set for "${name}" has disabled values that Dokploy cannot preserve. Enable or remove them in hPanel before editing this set in Dokploy.`,
		);
	}
};

const putRecordSet = async (
	config: HostingerConfig,
	zoneId: string,
	record: {
		type: string;
		name: string;
		content: string;
		ttl?: number;
	},
	overwrite = true,
) => {
	assertEditableType(record.type);
	const relative = toRelativeName(record.name, zoneId);
	await hostingerFetch(
		config,
		`/api/dns/v1/zones/${encodeURIComponent(zoneId)}`,
		{
			method: "PUT",
			body: JSON.stringify({
				overwrite,
				zone: [
					{
						name: relative,
						type: record.type,
						ttl: record.ttl ?? DEFAULT_TTL,
						records: splitContents(record.type, record.content).map(
							(content) => ({
								content,
							}),
						),
					},
				],
			}),
		},
	);
	return {
		id: buildRecordId(record.type, toFqdn(relative, zoneId)),
	};
};

const deleteRecordSet = async (
	config: HostingerConfig,
	zoneId: string,
	type: string,
	name: string,
) => {
	await hostingerFetch(
		config,
		`/api/dns/v1/zones/${encodeURIComponent(zoneId)}`,
		{
			method: "DELETE",
			body: JSON.stringify({
				filters: [{ name: toRelativeName(name, zoneId), type }],
			}),
		},
	);
};

export const hostingerClient: DnsClient<HostingerConfig> = {
	async listZones(config) {
		const domains = await hostingerFetch<HostingerDomain[]>(
			config,
			"/api/domains/v1/portfolio",
		);
		const seen = new Set<string>();
		const zones: { id: string; name: string }[] = [];
		for (const domain of domains) {
			if (
				typeof domain.domain !== "string" ||
				domain.domain.length === 0 ||
				domain.status !== "active"
			) {
				continue;
			}
			const name = domain.domain.trim();
			const key = name.toLowerCase();
			if (seen.has(key)) {
				continue;
			}
			seen.add(key);
			zones.push({ id: name, name });
		}
		return zones;
	},

	async listRecords(config, zoneId) {
		const sets = await listZoneSets(config, zoneId);

		return sets.flatMap((set) => {
			const type = set.type?.toUpperCase();
			if (!type || !EDITABLE_TYPES.has(type)) {
				return [];
			}
			const contents = (set.records ?? [])
				.filter((record) => !record.is_disabled)
				.map((record) => formatContent(type, record.content))
				.filter(Boolean);
			if (contents.length === 0) {
				return [];
			}
			const name = toFqdn(set.name ?? "@", zoneId);
			return [
				{
					id: buildRecordId(type, name),
					type,
					name,
					content: contents.join("\n"),
					ttl: set.ttl ?? DEFAULT_TTL,
				},
			];
		});
	},

	async upsertRecord(config, record) {
		assertEditableType(record.type);
		return await putRecordSet(config, record.zoneId, record, false);
	},

	async updateRecord(config, zoneId, recordId, record) {
		const { type: oldType, name: oldName } = parseRecordId(recordId);
		const nextName = normalizeFqdn(record.name, zoneId);
		const sameIdentity =
			oldType.toUpperCase() === record.type.toUpperCase() &&
			toRelativeName(oldName, zoneId) === toRelativeName(record.name, zoneId);

		const sets = await listZoneSets(config, zoneId);
		const oldSet = findRecordSet(
			sets,
			oldType,
			toRelativeName(oldName, zoneId),
		);
		assertNoDisabledValues(oldSet, oldType, oldName);
		if (!sameIdentity) {
			const destinationSet = findRecordSet(
				sets,
				record.type,
				toRelativeName(nextName, zoneId),
			);
			assertNoDisabledValues(destinationSet, record.type, nextName);
			if ((destinationSet?.records?.length ?? 0) > 0) {
				throw new Error(
					`Hostinger: a ${record.type} record set already exists for "${nextName}". Edit that set directly, or choose a different name or type.`,
				);
			}
		}

		const isSameName =
			toRelativeName(oldName, zoneId) ===
			toRelativeName(record.name, zoneId);
		const isConflictingTypeChange =
			!sameIdentity &&
			isSameName &&
			(oldType.toUpperCase() === "CNAME" ||
				record.type.toUpperCase() === "CNAME");

		// A CNAME cannot coexist with another type at the same name, so the old
		// set must go first. Restore it if the replacement cannot be created.
		if (isConflictingTypeChange && oldSet) {
			await deleteRecordSet(config, zoneId, oldType, oldName);
			try {
				return await putRecordSet(config, zoneId, {
					...record,
					name: nextName,
				});
			} catch (error) {
				const originalContent = (oldSet.records ?? [])
					.map((entry) => formatContent(oldType, entry.content))
					.filter(Boolean)
					.join("\n");
				if (originalContent) {
					try {
						await putRecordSet(config, zoneId, {
							type: oldType as typeof record.type,
							name: oldName,
							content: originalContent,
							ttl: oldSet.ttl,
						});
					} catch {
						throw new Error(
							`Hostinger: could not create the ${record.type} record and could not restore the original ${oldType} record for "${oldName}", which has been deleted. Recreate it manually: ${oldType} ${oldName} -> ${originalContent}`,
						);
					}
				}
				throw error;
			}
		}

		// Write the new set first so a failed PUT never leaves the zone without the old set.
		const result = await putRecordSet(config, zoneId, {
			...record,
			name: nextName,
		});

		if (!sameIdentity) {
			await deleteRecordSet(config, zoneId, oldType, oldName);
		}

		return result;
	},

	async deleteRecord(config, zoneId, recordId) {
		const { type, name } = parseRecordId(recordId);
		await deleteRecordSet(config, zoneId, type, name);
	},

	async testConnection(config) {
		await hostingerFetch(config, "/api/domains/v1/portfolio");
	},
};
