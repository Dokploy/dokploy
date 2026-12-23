import type {
	ListResourceRecordSetsCommandInput,
	ResourceRecordSet,
} from "@aws-sdk/client-route-53";
import type {
	DnsRecordType,
	route53DnsConfigSchema,
} from "@dokploy/server/db/schema";
import type { z } from "zod";
import type { DnsClient, DnsRecord, DnsZone } from "./types";

type Route53Config = z.infer<typeof route53DnsConfigSchema>;

const loadSdk = () => import("@aws-sdk/client-route-53");

const createClient = async (config: Route53Config) =>
	new (await loadSdk()).Route53Client({
		region: "us-east-1",
		credentials: {
			accessKeyId: config.accessKeyId,
			secretAccessKey: config.secretAccessKey,
		},
	});

const stripTrailingDot = (name: string) => name.replace(/\.$/, "");
const ensureTrailingDot = (name: string) =>
	name.endsWith(".") ? name : `${name}.`;
const stripZonePrefix = (id: string) => id.replace(/^\/hostedzone\//, "");

const qualifyRecordName = (name: string, zoneName: string) => {
	const normalizedZone = stripTrailingDot(zoneName.trim());
	const trimmed = name.trim();
	if (trimmed === "" || trimmed === "@" || trimmed === ".") {
		return normalizedZone;
	}
	const stripped = stripTrailingDot(trimmed);
	if (stripped === "" || stripped === "@") {
		return normalizedZone;
	}
	const lowerName = stripped.toLowerCase();
	const lowerZone = normalizedZone.toLowerCase();
	if (lowerName === lowerZone || lowerName.endsWith(`.${lowerZone}`)) {
		return stripped;
	}
	return `${stripped}.${normalizedZone}`;
};

const getZoneName = async (config: Route53Config, zoneId: string) => {
	const targetId = stripZonePrefix(zoneId);
	const client = await createClient(config);
	const { ListHostedZonesCommand } = await loadSdk();
	let marker: string | undefined;
	do {
		const response = await client.send(
			new ListHostedZonesCommand({ Marker: marker, MaxItems: 100 }),
		);
		for (const zone of response.HostedZones ?? []) {
			if (zone.Id && zone.Name && stripZonePrefix(zone.Id) === targetId) {
				return stripTrailingDot(zone.Name);
			}
		}
		marker = response.IsTruncated ? response.NextMarker : undefined;
	} while (marker);
	throw new Error(`Route53: hosted zone "${zoneId}" not found`);
};
// Route53 returns special characters in names as \ + three-digit octal code (e.g. * as \052).
// Escaped dots (\056) and backslashes (\134) stay escaped so decoded names remain unique.
const decodeRecordName = (name: string) =>
	name.replace(/\\([0-7]{3})/g, (match, code) =>
		code === "056" || code === "134"
			? match
			: String.fromCharCode(Number.parseInt(code, 8)),
	);

const buildRecordId = (type: string, name: string) =>
	`${type}:${stripTrailingDot(name)}`;

const parseRecordId = (id: string) => {
	const separatorIndex = id.indexOf(":");
	if (separatorIndex === -1) {
		throw new Error(`Invalid Route53 record id: "${id}"`);
	}
	return {
		type: id.slice(0, separatorIndex),
		name: id.slice(separatorIndex + 1),
	};
};

const findExactRecordSet = async (
	config: Route53Config,
	zoneId: string,
	type: string,
	name: string,
): Promise<ResourceRecordSet | undefined> => {
	const client = await createClient(config);
	const { ListResourceRecordSetsCommand } = await loadSdk();
	const response = await client.send(
		new ListResourceRecordSetsCommand({
			HostedZoneId: zoneId,
			StartRecordName: ensureTrailingDot(name),
			StartRecordType: type as ResourceRecordSet["Type"],
			MaxItems: 1,
		}),
	);
	const candidate = response.ResourceRecordSets?.[0];
	if (
		candidate &&
		candidate.Type === type &&
		stripTrailingDot(decodeRecordName(candidate.Name ?? "")).toLowerCase() ===
			stripTrailingDot(name).toLowerCase()
	) {
		return candidate;
	}
	return undefined;
};

const formatValue = (type: DnsRecordType, value: string) =>
	type === "TXT" && !value.startsWith('"') ? JSON.stringify(value) : value;

const buildRecordSet = (record: {
	type: DnsRecordType;
	name: string;
	content: string;
	ttl?: number;
}): ResourceRecordSet => ({
	Name: ensureTrailingDot(record.name),
	Type: record.type as ResourceRecordSet["Type"],
	TTL: record.ttl ?? 300,
	ResourceRecords: record.content
		.split("\n")
		.map((value) => value.trim())
		.filter(Boolean)
		.map((value) => ({ Value: formatValue(record.type, value) })),
});

export const route53Client: DnsClient<Route53Config> = {
	async listZones(config) {
		const client = await createClient(config);
		const { ListHostedZonesCommand } = await loadSdk();
		const zones: DnsZone[] = [];
		let marker: string | undefined;
		do {
			const response = await client.send(
				new ListHostedZonesCommand({ Marker: marker, MaxItems: 100 }),
			);
			for (const zone of response.HostedZones ?? []) {
				if (zone.Id && zone.Name) {
					zones.push({
						id: stripZonePrefix(zone.Id),
						name: stripTrailingDot(zone.Name),
						...(zone.Config?.PrivateZone ? { servable: false } : {}),
					});
				}
			}
			marker = response.IsTruncated ? response.NextMarker : undefined;
		} while (marker);
		return zones;
	},

	async listRecords(config, zoneId) {
		const client = await createClient(config);
		const { ListResourceRecordSetsCommand } = await loadSdk();
		const records: {
			id: string;
			type: string;
			name: string;
			content: string;
			ttl: number;
		}[] = [];
		let nextName: string | undefined;
		let nextType: string | undefined;
		do {
			const response = await client.send(
				new ListResourceRecordSetsCommand({
					HostedZoneId: zoneId,
					StartRecordName: nextName,
					StartRecordType: nextType as ResourceRecordSet["Type"] | undefined,
				}),
			);
			for (const set of response.ResourceRecordSets ?? []) {
				if (!set.Name || !set.Type || !set.ResourceRecords?.length) {
					continue;
				}
				const name = decodeRecordName(set.Name);
				records.push({
					id: buildRecordId(set.Type, name),
					type: set.Type,
					name: stripTrailingDot(name),
					content: set.ResourceRecords.map((r) => r.Value).join("\n"),
					ttl: set.TTL ?? 300,
				});
			}
			nextName = response.IsTruncated ? response.NextRecordName : undefined;
			nextType = response.IsTruncated ? response.NextRecordType : undefined;
		} while (nextName);
		return records;
	},

	async findRecordsByName(config, zoneId, name) {
		const client = await createClient(config);
		const { ListResourceRecordSetsCommand } = await loadSdk();
		const target = stripTrailingDot(name).toLowerCase();
		const records: DnsRecord[] = [];
		let start: Pick<
			ListResourceRecordSetsCommandInput,
			"StartRecordName" | "StartRecordType" | "StartRecordIdentifier"
		> = {
			// Route53 lists wildcards under their escaped form, so start from that.
			StartRecordName: ensureTrailingDot(target.replace(/^\*\./, "\\052.")),
		};
		while (true) {
			const response = await client.send(
				new ListResourceRecordSetsCommand({ HostedZoneId: zoneId, ...start }),
			);
			// Sets come sorted by name, so the first other name ends the match.
			for (const set of response.ResourceRecordSets ?? []) {
				const setName = stripTrailingDot(
					decodeRecordName(set.Name ?? ""),
				).toLowerCase();
				if (setName !== target) {
					return records;
				}
				if (!set.Type) {
					continue;
				}
				const kind = set.SetIdentifier
					? "routing-policy"
					: set.AliasTarget
						? "alias"
						: undefined;
				records.push({
					id: buildRecordId(set.Type, setName),
					type: set.Type,
					name: setName,
					content: set.AliasTarget
						? (set.AliasTarget.DNSName ?? "")
						: (set.ResourceRecords ?? []).map((r) => r.Value).join("\n"),
					ttl: set.TTL ?? 300,
					...(kind ? { kind } : {}),
				});
			}
			if (!response.IsTruncated) {
				return records;
			}
			start = {
				StartRecordName: response.NextRecordName,
				StartRecordType: response.NextRecordType,
				StartRecordIdentifier: response.NextRecordIdentifier,
			};
		}
	},

	async upsertRecord(config, record) {
		const client = await createClient(config);
		const { ChangeResourceRecordSetsCommand } = await loadSdk();
		const zoneName = await getZoneName(config, record.zoneId);
		const qualifiedName = qualifyRecordName(record.name, zoneName);
		const existing = await findExactRecordSet(
			config,
			record.zoneId,
			record.type,
			qualifiedName,
		);
		const recordSet = buildRecordSet({ ...record, name: qualifiedName });
		if (existing?.ResourceRecords?.length) {
			const values = new Set([
				...existing.ResourceRecords.map((r) => r.Value),
				...(recordSet.ResourceRecords ?? []).map((r) => r.Value),
			]);
			recordSet.ResourceRecords = [...values].map((Value) => ({ Value }));
		}
		await client.send(
			new ChangeResourceRecordSetsCommand({
				HostedZoneId: record.zoneId,
				ChangeBatch: {
					Changes: [{ Action: "UPSERT", ResourceRecordSet: recordSet }],
				},
			}),
		);
		return { id: buildRecordId(record.type, qualifiedName) };
	},

	async updateRecord(config, zoneId, recordIdInput, record) {
		const { type: oldType, name: oldName } = parseRecordId(recordIdInput);
		const client = await createClient(config);
		const { ChangeResourceRecordSetsCommand } = await loadSdk();
		const zoneName = await getZoneName(config, zoneId);
		const qualifiedName = qualifyRecordName(record.name, zoneName);

		const changes: {
			Action: "DELETE" | "UPSERT";
			ResourceRecordSet: ResourceRecordSet;
		}[] = [];

		const sameIdentity =
			oldType === record.type &&
			stripTrailingDot(oldName).toLowerCase() === qualifiedName.toLowerCase();

		if (!sameIdentity) {
			const existing = await findExactRecordSet(
				config,
				zoneId,
				oldType,
				oldName,
			);
			if (existing) {
				changes.push({ Action: "DELETE", ResourceRecordSet: existing });
			}
		}

		changes.push({
			Action: "UPSERT",
			ResourceRecordSet: buildRecordSet({ ...record, name: qualifiedName }),
		});

		await client.send(
			new ChangeResourceRecordSetsCommand({
				HostedZoneId: zoneId,
				ChangeBatch: { Changes: changes },
			}),
		);

		return { id: buildRecordId(record.type, qualifiedName) };
	},

	async deleteRecord(config, zoneId, recordIdInput) {
		const { type, name } = parseRecordId(recordIdInput);
		const existing = await findExactRecordSet(config, zoneId, type, name);
		if (!existing) {
			throw new Error(`Route53: record "${name}" (${type}) not found`);
		}
		const client = await createClient(config);
		const { ChangeResourceRecordSetsCommand } = await loadSdk();
		await client.send(
			new ChangeResourceRecordSetsCommand({
				HostedZoneId: zoneId,
				ChangeBatch: {
					Changes: [{ Action: "DELETE", ResourceRecordSet: existing }],
				},
			}),
		);
	},

	async testConnection(config) {
		const client = await createClient(config);
		const { ListHostedZonesCommand } = await loadSdk();
		await client.send(new ListHostedZonesCommand({ MaxItems: 1 }));
	},
};
