import dns from "node:dns";
import { BlockList, isIPv4 } from "node:net";
import { domainToASCII } from "node:url";
import { db } from "@dokploy/server/db";
import {
	type DnsProviderConfig,
	type DomainDnsRecord,
	type DomainDnsState,
	type DomainDnsStatus,
	domains,
	webServerSettings,
} from "@dokploy/server/db/schema";
import {
	type DnsRecord,
	type DnsZone,
	getDnsClient,
} from "@dokploy/server/utils/dns";
import { isDnsAutomatableHost } from "@dokploy/server/utils/hostname-validation";
import {
	manageDomain,
	removeDomain,
} from "@dokploy/server/utils/traefik/domain";
import { updateServerTraefik } from "@dokploy/server/utils/traefik/web-server";
import {
	and,
	count,
	eq,
	inArray,
	isNotNull,
	notInArray,
	or,
	sql,
} from "drizzle-orm";
import { findApplicationById } from "./application";
import { findComposeById } from "./compose";
import { type DnsProvider, findDnsProviderById } from "./dns-provider";
import { type Domain, withTimeout } from "./domain";
import { findServerById } from "./server";
import { getWebServerSettings } from "./web-server-settings";

const ZONE_CACHE_TTL_MS = 5 * 60_000;
const zoneCache = new Map<string, { expiresAt: number; zones: DnsZone[] }>();

export const invalidateDnsZoneCache = (dnsProviderId: string) => {
	zoneCache.delete(dnsProviderId);
};

export const getProviderZones = async (provider: DnsProvider) => {
	const cached = zoneCache.get(provider.dnsProviderId);
	if (cached && cached.expiresAt > Date.now()) {
		return cached.zones;
	}
	const zones = await getDnsClient(provider.config.providerType).listZones(
		provider.config,
	);
	zoneCache.set(provider.dnsProviderId, {
		expiresAt: Date.now() + ZONE_CACHE_TTL_MS,
		zones,
	});
	return zones;
};

export const normalizeDnsName = (name: string) => {
	const cleaned = name.trim().toLowerCase().replace(/\.$/, "");
	return domainToASCII(cleaned) || cleaned;
};

const isInZone = (host: string, zone: string) =>
	host === zone || host.endsWith(`.${zone}`);

export const findZoneForHost = (zones: DnsZone[], host: string) => {
	const normalizedHost = normalizeDnsName(host);
	return zones
		.filter(
			(zone) =>
				zone.servable !== false &&
				isInZone(normalizedHost, normalizeDnsName(zone.name)),
		)
		.sort((a, b) => b.name.length - a.name.length)[0];
};

const NAMESERVER_PATTERNS: Record<DnsProviderConfig["providerType"], string[]> =
	{
		cloudflare: [".ns.cloudflare.com"],
		route53: [".awsdns-"],
		porkbun: [".porkbun.com"],
		infomaniak: [".infomaniak.ch", ".infomaniak.com"],
		ovh: [".ovh.net", ".ovh.ca", ".anycast.me"],
	};

const isZoneDelegatedTo = async (
	providerType: DnsProviderConfig["providerType"],
	zoneName: string,
): Promise<boolean | null> => {
	const nameServers = await withTimeout(dns.promises.resolveNs(zoneName), 5000);
	if (!nameServers?.length) {
		return null;
	}
	const patterns = NAMESERVER_PATTERNS[providerType];
	return nameServers.some((ns) =>
		patterns.some((pattern) => `.${ns.toLowerCase()}`.includes(pattern)),
	);
};

const nonPublicIPv4 = new BlockList();
for (const [subnet, prefix] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 3],
] as const) {
	nonPublicIPv4.addSubnet(subnet, prefix, "ipv4");
}

export const isPublicIPv4 = (ip: string) =>
	isIPv4(ip) && !nonPublicIPv4.check(ip, "ipv4");

const resolveTargetIp = async (
	serverId: string | null,
): Promise<{ ip: string } | { error: string }> => {
	const ip = serverId
		? (await findServerById(serverId)).ipAddress
		: (await getWebServerSettings())?.serverIp;
	const location = serverId
		? "the server settings"
		: "Web Server settings (Server IP)";
	if (!ip) {
		return { error: `Set the server IP in ${location} to manage DNS` };
	}
	if (!isPublicIPv4(ip.trim())) {
		return {
			error: `The server IP (${ip}) is not a public IPv4 address. Set a public IPv4 in ${location} to manage DNS`,
		};
	}
	return { ip: ip.trim() };
};

const recordValues = (record: DnsRecord) =>
	record.content
		.split("\n")
		.map((value) => value.trim())
		.filter(Boolean);

export type DnsPlan = { warnings: string[] } & (
	| { action: "noop"; status: "synced" | "adopted"; record: DomainDnsRecord }
	| { action: "create" }
	| {
			action: "update";
			recordId: string;
			content: string;
			// The record starts pointing at this server, not just a proxy or TTL change.
			retargeted: boolean;
			ttl?: number;
			proxied?: boolean;
			record: DomainDnsRecord;
	  }
	| { action: "adopt"; record: DomainDnsRecord }
	| { action: "covered" }
	| { action: "conflict"; reason: string; replaceable?: boolean }
);

export const planDomainDns = ({
	host,
	zoneName,
	desiredIp,
	current,
	exact,
	wildcard,
	replace = false,
	proxied,
	interrupted = false,
}: {
	host: string;
	zoneName: string;
	desiredIp: string;
	current: DomainDnsRecord | null;
	exact: DnsRecord[];
	wildcard: DnsRecord[];
	replace?: boolean;
	proxied?: boolean;
	// A create interrupted by a crash leaves the intent pending; after a provider error the user may have added the record by hand.
	interrupted?: boolean;
}): DnsPlan => {
	const warnings = exact.some((record) => record.type === "AAAA")
		? [
				`An AAAA record exists for ${host}. IPv6 clients and Let's Encrypt may reach another address`,
			]
		: [];

	if (exact.some((record) => record.kind)) {
		return {
			action: "conflict",
			reason: `An ALIAS or routing policy record exists for ${host}`,
			warnings,
		};
	}
	if (exact.some((record) => record.type === "CNAME")) {
		return {
			action: "conflict",
			reason: `A CNAME record already exists for ${host}`,
			warnings,
		};
	}

	const aRecords = exact.filter((record) => record.type === "A");
	const own = current?.recordId
		? aRecords.find((record) => record.id === current.recordId)
		: undefined;

	const changedOutside =
		own &&
		current &&
		!recordValues(own).includes(current.content) &&
		!recordValues(own).includes(desiredIp);
	if (changedOutside && !replace) {
		return {
			action: "conflict",
			reason: `${host} was changed outside Dokploy and points to ${recordValues(own).join(", ")}`,
			replaceable: aRecords.length === 1,
			warnings,
		};
	}

	if (own && current && !changedOutside) {
		const values = recordValues(own);
		const next = [
			...new Set([
				...values.filter((value) => value !== current.content),
				desiredIp,
			]),
		];
		const record = { ...current, content: desiredIp };
		const proxyChanged =
			current.managed && proxied !== undefined && own.proxied !== proxied;
		if (
			!proxyChanged &&
			next.length === values.length &&
			next.every((value) => values.includes(value))
		) {
			return {
				action: "noop",
				status: current.managed ? "synced" : "adopted",
				record,
				warnings,
			};
		}
		return {
			action: "update",
			recordId: own.id,
			content: next.join("\n"),
			retargeted: !values.includes(desiredIp),
			ttl: own.ttl,
			proxied: current.managed && proxied !== undefined ? proxied : own.proxied,
			record,
			warnings,
		};
	}

	const single = aRecords.length === 1 ? aRecords[0] : undefined;
	if (single && recordValues(single).includes(desiredIp)) {
		const pendingIntent =
			interrupted && current?.managed === true && !current.recordId;
		return {
			action: "adopt",
			record: {
				recordId: single.id,
				name: host,
				type: "A",
				content: desiredIp,
				managed: pendingIntent && recordValues(single).length === 1,
			},
			warnings,
		};
	}

	if (aRecords.length > 0) {
		if (replace && single) {
			return {
				action: "update",
				recordId: single.id,
				content: desiredIp,
				retargeted: true,
				ttl: single.ttl,
				proxied: proxied ?? single.proxied,
				record: {
					recordId: single.id,
					name: host,
					type: "A",
					content: desiredIp,
					managed: true,
				},
				warnings,
			};
		}
		const pointsTo = aRecords.flatMap(recordValues).join(", ");
		return {
			action: "conflict",
			reason: `${host} points to ${pointsTo}, not managed by Dokploy`,
			replaceable: !!single,
			warnings,
		};
	}

	const wildcardCovers =
		exact.length === 0 &&
		host !== zoneName &&
		wildcard.some(
			(record) =>
				record.type === "A" &&
				!record.kind &&
				recordValues(record).length === 1 &&
				recordValues(record)[0] === desiredIp,
		);
	if (wildcardCovers) {
		return { action: "covered", warnings };
	}

	const overridden = wildcard.find((record) => record.type !== "AAAA");
	return {
		action: "create",
		warnings: overridden
			? [
					...warnings,
					`${overridden.name} points to ${recordValues(overridden).join(", ")}; the new record overrides it for ${host}`,
				]
			: warnings,
	};
};

export const pendingDnsState = (proxied: boolean): DomainDnsState => ({
	zoneId: "",
	zoneName: "",
	record: null,
	status: "pending",
	error: null,
	syncedAt: null,
	proxied,
});

const locks = new Map<string, Promise<unknown>>();

// Dokploy runs as a single process, so an in-memory queue is enough to serialize syncs of one host.
const withHostLock = async <T>(key: string, fn: () => Promise<T>) => {
	const previous = locks.get(key) ?? Promise.resolve();
	const run = previous.catch(() => undefined).then(fn);
	locks.set(key, run);
	try {
		return await run;
	} finally {
		if (locks.get(key) === run) {
			locks.delete(key);
		}
	}
};

const findDomainOrNull = (domainId: string) =>
	db.query.domains.findFirst({ where: eq(domains.domainId, domainId) });

const getDomainServiceContext = async (domain: Domain) => {
	const service = domain.applicationId
		? await findApplicationById(domain.applicationId)
		: domain.composeId
			? await findComposeById(domain.composeId)
			: null;
	return service
		? {
				organizationId: service.environment.project.organizationId,
				serverId: service.serverId ?? null,
			}
		: null;
};

const saveDnsState = async (
	domainId: string,
	dnsState: DomainDnsState,
	guard?: { host: string; dnsProviderId: string },
) => {
	await db
		.update(domains)
		.set({ dns: dnsState })
		.where(
			and(
				eq(domains.domainId, domainId),
				...(guard
					? [
							eq(domains.host, guard.host),
							eq(domains.dnsProviderId, guard.dnsProviderId),
						]
					: []),
			),
		);
};

export interface DomainDnsSyncResult {
	status: DomainDnsStatus;
	error: string | null;
	warnings: string[];
	changed: boolean;
	// The host just started pointing at the server, so a certificate request may have failed before.
	newlyRouted?: boolean;
}

const dnsLockKey = (provider: DnsProvider, host: string) =>
	`${provider.dnsProviderId}:${normalizeDnsName(host)}`;

interface PlanContext {
	provider: DnsProvider;
	zone: DnsZone;
	host: string;
	desiredIp: string;
	exact: DnsRecord[];
	wildcard: DnsRecord[];
}

type ContextResult = { context: PlanContext } | { error: string };

const loadPlanContext = async ({
	provider,
	host,
	serverId,
}: {
	provider: DnsProvider;
	host: string;
	serverId: string | null;
}): Promise<ContextResult> => {
	if (!isDnsAutomatableHost(host)) {
		return { error: `${host} can't be managed automatically` };
	}
	const target = await resolveTargetIp(serverId);
	if ("error" in target) {
		return { error: target.error };
	}
	const normalizedHost = normalizeDnsName(host);
	const zone = findZoneForHost(
		await getProviderZones(provider),
		normalizedHost,
	);
	if (!zone) {
		return { error: `No zone in ${provider.name} contains ${normalizedHost}` };
	}
	const zoneName = normalizeDnsName(zone.name);
	const client = getDnsClient(provider.config.providerType);
	const parent = normalizedHost.slice(normalizedHost.indexOf(".") + 1);
	const [exact, wildcard] = await Promise.all([
		client.findRecordsByName(provider.config, zone.id, normalizedHost),
		normalizedHost !== zoneName && isInZone(parent, zoneName)
			? client.findRecordsByName(provider.config, zone.id, `*.${parent}`)
			: Promise.resolve([]),
	]);
	return {
		context: {
			provider,
			zone: { ...zone, name: zoneName },
			host: normalizedHost,
			desiredIp: target.ip,
			exact,
			wildcard,
		},
	};
};

const currentRecordFor = (
	state: DomainDnsState | null,
	context: PlanContext,
) =>
	state?.record &&
	state.zoneId === context.zone.id &&
	state.record.name === context.host
		? state.record
		: null;

export const previewDomainDns = async ({
	provider,
	host,
	serverId,
	state,
}: {
	provider: DnsProvider;
	host: string;
	serverId: string | null;
	state: DomainDnsState | null;
}) => {
	const result = await loadPlanContext({ provider, host, serverId });
	if ("error" in result) {
		return { action: "error" as const, error: result.error, warnings: [] };
	}
	const { context } = result;
	const delegated = await isZoneDelegatedTo(
		provider.config.providerType,
		context.zone.name,
	);
	const plan = planDomainDns({
		host: context.host,
		zoneName: context.zone.name,
		desiredIp: context.desiredIp,
		current: currentRecordFor(state, context),
		exact: context.exact,
		wildcard: context.wildcard,
	});
	const existing = context.exact
		.filter((record) => record.type === "A")
		.flatMap(recordValues);
	return {
		...plan,
		host: context.host,
		ip: context.desiredIp,
		zoneName: context.zone.name,
		existing,
		warnings:
			delegated === false
				? [
						...plan.warnings,
						`Nameservers for ${context.zone.name} don't point to ${provider.name}; the record won't resolve`,
					]
				: plan.warnings,
	};
};

interface DnsTarget {
	host: string;
	dnsProviderId: string | null;
	dns: DomainDnsState | null;
}

// A domain row or the panel settings: where the link to the provider and its state live.
interface DnsTargetStore {
	load(): Promise<DnsTarget | null>;
	// The guard drops writes from a sync that started before the host or provider changed.
	save(
		state: DomainDnsState,
		guard?: { host: string; dnsProviderId: string },
	): Promise<void>;
	unlink(): Promise<void>;
	// Where the target runs, from the last load().
	resolveService(): Promise<{
		organizationId: string | null;
		serverId: string | null;
	} | null>;
}

const domainStore = (domainId: string): DnsTargetStore => {
	let loaded: Domain | null = null;
	return {
		load: async () => {
			loaded = (await findDomainOrNull(domainId)) ?? null;
			return loaded;
		},
		save: (state, guard) => saveDnsState(domainId, state, guard),
		unlink: async () => {
			await db
				.update(domains)
				.set({ dnsProviderId: null, dns: null })
				.where(eq(domains.domainId, domainId));
		},
		resolveService: async () =>
			loaded ? await getDomainServiceContext(loaded) : null,
	};
};

const panelStore: DnsTargetStore = {
	load: async () => {
		const settings = await getWebServerSettings();
		return settings?.host
			? {
					host: settings.host,
					dnsProviderId: settings.dnsProviderId,
					dns: settings.dns,
				}
			: null;
	},
	save: async (state, guard) => {
		await db
			.update(webServerSettings)
			.set({ dns: state })
			.where(
				guard
					? and(
							eq(webServerSettings.host, guard.host),
							eq(webServerSettings.dnsProviderId, guard.dnsProviderId),
						)
					: undefined,
			);
	},
	unlink: async () => {
		await db.update(webServerSettings).set({ dnsProviderId: null, dns: null });
	},
	resolveService: async () => ({ organizationId: null, serverId: null }),
};

const syncTarget = async (
	store: DnsTargetStore,
	{ replace = false }: { replace?: boolean } = {},
): Promise<DomainDnsSyncResult | null> => {
	const initial = await store.load();
	if (!initial?.dnsProviderId) {
		return null;
	}
	const provider = await findDnsProviderById(initial.dnsProviderId).catch(
		() => null,
	);
	if (!provider) {
		const error = "The DNS provider couldn't be loaded";
		await store.save({
			...(initial.dns ?? pendingDnsState(false)),
			status: "error",
			error,
		});
		return { status: "error", error, warnings: [], changed: false };
	}

	const result = await withHostLock<DomainDnsSyncResult | "retry" | null>(
		dnsLockKey(provider, initial.host),
		async () => {
			const target = await store.load();
			if (target?.dnsProviderId !== provider.dnsProviderId) {
				return null;
			}
			if (normalizeDnsName(target.host) !== normalizeDnsName(initial.host)) {
				return "retry";
			}
			const previous = target.dns;
			const proxied = previous?.proxied ?? false;
			const save = (state: DomainDnsState) =>
				store.save(state, {
					host: target.host,
					dnsProviderId: provider.dnsProviderId,
				});
			let record = previous?.record ?? null;
			const fail = async (error: string): Promise<DomainDnsSyncResult> => {
				await save({
					zoneId: previous?.zoneId ?? "",
					zoneName: previous?.zoneName ?? "",
					record,
					status: "error",
					error,
					syncedAt: previous?.syncedAt ?? null,
					proxied,
				});
				return { status: "error", error, warnings: [], changed: false };
			};

			try {
				const service = await store.resolveService();
				if (!service) {
					return await fail(
						"Only application and compose domains can be managed",
					);
				}
				if (
					service.organizationId &&
					service.organizationId !== provider.organizationId
				) {
					return await fail("The DNS provider belongs to another organization");
				}
				const result = await loadPlanContext({
					provider,
					host: target.host,
					serverId: service.serverId,
				});
				if ("error" in result) {
					return await fail(result.error);
				}
				const { context } = result;
				const client = getDnsClient(provider.config.providerType);
				const isCloudflare = provider.config.providerType === "cloudflare";
				const current = currentRecordFor(previous, context);
				const plan = planDomainDns({
					host: context.host,
					zoneName: context.zone.name,
					desiredIp: context.desiredIp,
					current,
					exact: context.exact,
					wildcard: context.wildcard,
					replace,
					proxied: isCloudflare ? proxied : undefined,
					interrupted: previous?.status === "pending",
				});
				const base = {
					zoneId: context.zone.id,
					zoneName: context.zone.name,
					proxied,
				};
				const now = new Date().toISOString();
				const done = async (
					status: DomainDnsStatus,
					record: DomainDnsRecord | null,
					changed: boolean,
					newlyRouted = false,
				): Promise<DomainDnsSyncResult> => {
					await save({ ...base, record, status, error: null, syncedAt: now });
					return {
						status,
						error: null,
						warnings: plan.warnings,
						changed,
						newlyRouted,
					};
				};

				switch (plan.action) {
					case "conflict":
						await save({
							...base,
							record: current,
							status: "conflict",
							error: plan.reason,
							replaceable: plan.replaceable,
							syncedAt: previous?.syncedAt ?? null,
						});
						return {
							status: "conflict",
							error: plan.reason,
							warnings: plan.warnings,
							changed: false,
						};
					case "covered":
						return await done("covered", null, false);
					case "noop":
						return await done(plan.status, plan.record, false);
					case "adopt":
						return await done(
							plan.record.managed ? "synced" : "adopted",
							plan.record,
							false,
						);
					case "update": {
						const updated = await client.updateRecord(
							provider.config,
							context.zone.id,
							plan.recordId,
							{
								type: "A",
								name: context.host,
								content: plan.content,
								ttl: plan.ttl,
								...(isCloudflare && { proxied: plan.proxied }),
							},
						);
						return await done(
							plan.record.managed ? "synced" : "adopted",
							{ ...plan.record, recordId: updated.id },
							true,
							plan.retargeted,
						);
					}
					case "create": {
						const intent: DomainDnsRecord = {
							recordId: null,
							name: context.host,
							type: "A",
							content: context.desiredIp,
							managed: true,
						};
						record = intent;
						await save({
							...base,
							record: intent,
							status: "pending",
							error: null,
							syncedAt: previous?.syncedAt ?? null,
						});
						const created = await client.upsertRecord(provider.config, {
							zoneId: context.zone.id,
							type: "A",
							name: context.host,
							content: context.desiredIp,
							...(isCloudflare && { proxied }),
						});
						return await done(
							"synced",
							{ ...intent, recordId: created.id },
							true,
							true,
						);
					}
				}
			} catch (error) {
				return await fail(
					error instanceof Error
						? error.message
						: "Error syncing the DNS record",
				);
			}
		},
	);
	// The host changed while waiting for the lock of the old one.
	return result === "retry" ? syncTarget(store, { replace }) : result;
};

export const syncDomainDns = (
	domainId: string,
	options: { replace?: boolean } = {},
) => syncTarget(domainStore(domainId), options);

export const syncPanelDns = (options: { replace?: boolean } = {}) =>
	syncTarget(panelStore, options);

const deleteOwnRecord = async (
	provider: DnsProvider,
	state: DomainDnsState,
	record: DomainDnsRecord,
) => {
	const { zoneId } = state;
	if (!record.recordId && state.status !== "pending") {
		return;
	}
	const client = getDnsClient(provider.config.providerType);
	const sameName = await client.findRecordsByName(
		provider.config,
		zoneId,
		record.name,
	);
	// Without an id the create may still have landed; the plan only creates when no A record existed.
	const existing = record.recordId
		? sameName.find((candidate) => candidate.id === record.recordId)
		: sameName.find(
				(candidate) =>
					candidate.type === "A" &&
					recordValues(candidate).join() === record.content,
			);
	if (!existing || existing.kind) {
		return;
	}
	const remaining = recordValues(existing).filter(
		(value) => value !== record.content,
	);
	if (remaining.length === 0) {
		await client.deleteRecord(provider.config, zoneId, existing.id);
		return;
	}
	// Only Route53 stores several values in one record; elsewhere a different value means the user changed it.
	if (provider.config.providerType === "route53") {
		await client.updateRecord(provider.config, zoneId, existing.id, {
			type: "A",
			name: record.name,
			content: remaining.join("\n"),
			ttl: existing.ttl,
		});
	}
};

// Unlinks the target from its provider. The record it created is deleted, or handed to
// another domain of the same provider that still uses the host.
const releaseTarget = async (
	store: DnsTargetStore,
	excludeDomainIds: string[] = [],
) => {
	const initial = await store.load();
	if (!initial?.dnsProviderId) {
		return;
	}
	const provider = await findDnsProviderById(initial.dnsProviderId);
	const heirId = await withHostLock(
		dnsLockKey(provider, initial.host),
		async () => {
			const target = await store.load();
			if (target?.dnsProviderId !== provider.dnsProviderId) {
				return null;
			}
			const state = target.dns;
			const record = state?.record;
			let heirId: string | null = null;
			if (state && record?.managed) {
				const heir = (
					await db.query.domains.findMany({
						where: and(
							eq(domains.dnsProviderId, provider.dnsProviderId),
							...(excludeDomainIds.length
								? [notInArray(domains.domainId, excludeDomainIds)]
								: []),
						),
						columns: { domainId: true, host: true, dns: true },
					})
				).find((candidate) => normalizeDnsName(candidate.host) === record.name);
				if (heir) {
					await saveDnsState(heir.domainId, {
						zoneId: state.zoneId,
						zoneName: state.zoneName,
						proxied: heir.dns?.proxied ?? state.proxied,
						record,
						status: "pending",
						error: null,
						syncedAt: state.syncedAt,
					});
					heirId = heir.domainId;
				} else {
					if (
						!(await isHostUsedInOrganization(
							record.name,
							provider.organizationId,
							excludeDomainIds,
							store !== panelStore,
						))
					) {
						await deleteOwnRecord(provider, state, record);
					}
				}
			}
			await store.unlink();
			return heirId;
		},
	);
	if (heirId) {
		await syncDomainDns(heirId);
	}
};

// Domains without DNS management may still route through the record. Only the provider's
// organization counts: hosts aren't unique across organizations.
const isHostUsedInOrganization = async (
	host: string,
	organizationId: string,
	excludeDomainIds: string[],
	includePanel: boolean,
) => {
	if (includePanel) {
		const panel = await getWebServerSettings();
		if (panel?.host && normalizeDnsName(panel.host) === host) {
			return true;
		}
	}
	const sameHost = await db.query.domains.findMany({
		where: and(
			sql`lower(${domains.host}) = ${host}`,
			...(excludeDomainIds.length
				? [notInArray(domains.domainId, excludeDomainIds)]
				: []),
		),
	});
	for (const domain of sameHost) {
		const context = await getDomainServiceContext(domain);
		if (context?.organizationId === organizationId) {
			return true;
		}
	}
	return false;
};

// `batch` lists domains released together (a service or server going away), so none of
// them keeps the record alive for the others.
export const releaseDomainDns = (domainId: string, batch: string[] = []) =>
	releaseTarget(domainStore(domainId), [domainId, ...batch]);

export const releasePanelDns = () => releaseTarget(panelStore);

export const findManagedDomainsForServer = async (
	serverId: string | null,
	{ linkedOnly = true } = {},
) => {
	const linked = await db.query.domains.findMany({
		where: linkedOnly ? isNotNull(domains.dnsProviderId) : undefined,
		columns: { domainId: true, host: true },
		with: {
			application: { columns: { serverId: true } },
			compose: { columns: { serverId: true } },
		},
	});
	return linked.filter((domain) => {
		const service = domain.application ?? domain.compose;
		return service && (service.serverId ?? null) === serverId;
	});
};

export const resyncDomainsDns = async (domainIds: string[]) => {
	for (const domainId of domainIds) {
		const result = await syncDomainDns(domainId).catch(() => null);
		if (result?.newlyRouted) {
			void reapplyRouterWhenResolvable(domainId).catch(() => undefined);
		}
	}
};

const AUTHORITATIVE_WAIT_MS = 5 * 60_000;
const AUTHORITATIVE_POLL_MS = 10_000;
// Traefik merges file changes made within its providers throttle (2s by default), so a
// removal followed right away by the same config would look like no change at all.
const TRAEFIK_RELOAD_GAP_MS = 5_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const resolvesAuthoritatively = async (
	zoneName: string,
	host: string,
	ip: string,
) => {
	const nameServers = await dns.promises
		.resolveNs(zoneName)
		.catch((): string[] => []);
	const addresses = (
		await Promise.all(
			nameServers.map((ns) =>
				dns.promises.resolve4(ns).catch((): string[] => []),
			),
		)
	).flat();
	if (addresses.length === 0) {
		return false;
	}
	const resolver = new dns.promises.Resolver({ timeout: 3000, tries: 1 });
	resolver.setServers(addresses);
	const answers = await resolver.resolve4(host).catch((): string[] => []);
	return answers.includes(ip);
};

interface ResolvableTarget {
	https: boolean;
	certificateType: string;
	dns: DomainDnsState | null;
}

// Traefik asks Let's Encrypt for the certificate as soon as the router appears, before the
// record exists, and doesn't retry until the router changes. Re-create it once the zone answers.
const reapplyWhenResolvable = async <T extends ResolvableTarget>(
	load: () => Promise<T | null | undefined>,
	reapply: (target: T) => Promise<void>,
) => {
	const deadline = Date.now() + AUTHORITATIVE_WAIT_MS;
	while (Date.now() < deadline) {
		const target = await load();
		const record = target?.dns?.record;
		if (
			!target?.https ||
			target.certificateType !== "letsencrypt" ||
			!record ||
			!target.dns?.zoneName ||
			target.dns.proxied
		) {
			return;
		}
		if (
			await resolvesAuthoritatively(
				target.dns.zoneName,
				record.name,
				record.content,
			)
		) {
			await reapply(target);
			return;
		}
		await sleep(AUTHORITATIVE_POLL_MS);
	}
};

export const reapplyRouterWhenResolvable = (domainId: string) =>
	reapplyWhenResolvable(
		async () => {
			const domain = await findDomainOrNull(domainId);
			return domain?.applicationId ? domain : null;
		},
		async (domain) => {
			if (!domain.applicationId) return;
			const application = await findApplicationById(domain.applicationId);
			await removeDomain(application, domain.uniqueConfigKey);
			await sleep(TRAEFIK_RELOAD_GAP_MS);
			// The domain may have been edited or deleted during the gap.
			const current = await findDomainOrNull(domainId);
			if (current?.applicationId === domain.applicationId) {
				await manageDomain(application, current);
			}
		},
	);

export const reapplyPanelWhenResolvable = () =>
	reapplyWhenResolvable(getWebServerSettings, async (settings) => {
		if (settings.host) {
			updateServerTraefik({ ...settings, https: false }, settings.host);
			await sleep(TRAEFIK_RELOAD_GAP_MS);
			const current = await getWebServerSettings();
			if (current?.host) {
				updateServerTraefik(current, current.host);
			}
		}
	});

const releaseDnsForDomains = async (
	list: Pick<Domain, "domainId">[],
	goingAway: string[] = list.map((domain) => domain.domainId),
) => {
	for (const domain of list) {
		await releaseDomainDns(domain.domainId, goingAway).catch((error) =>
			console.error(
				`Error releasing the DNS record of ${domain.domainId}`,
				error,
			),
		);
	}
};

export const releaseDnsForServices = async (services: {
	applicationIds?: string[];
	composeIds?: string[];
}) => {
	const goingAway = await findLinkedDomainsByService(services, {
		linkedOnly: false,
	});
	await releaseDnsForDomains(
		goingAway.filter((domain) => domain.dnsProviderId),
		goingAway.map((domain) => domain.domainId),
	);
};

export const releaseDnsForServer = async (serverId: string) => {
	const onServer = await findManagedDomainsForServer(serverId, {
		linkedOnly: false,
	});
	await releaseDnsForDomains(
		await findManagedDomainsForServer(serverId),
		onServer.map((domain) => domain.domainId),
	);
};

export const findLinkedDomainsByService = async (
	{
		applicationIds = [],
		composeIds = [],
	}: {
		applicationIds?: string[];
		composeIds?: string[];
	},
	{ linkedOnly = true } = {},
) => {
	const byService = [
		...(applicationIds.length
			? [inArray(domains.applicationId, applicationIds)]
			: []),
		...(composeIds.length ? [inArray(domains.composeId, composeIds)] : []),
	];
	if (byService.length === 0) {
		return [];
	}
	return await db.query.domains.findMany({
		where: linkedOnly
			? and(isNotNull(domains.dnsProviderId), or(...byService))
			: or(...byService),
	});
};

export const countLinkedDomainsByProvider = async (
	dnsProviderIds: string[],
) => {
	const counts = new Map<string, number>();
	if (dnsProviderIds.length === 0) {
		return counts;
	}
	const rows = await db
		.select({ dnsProviderId: domains.dnsProviderId, total: count() })
		.from(domains)
		.where(inArray(domains.dnsProviderId, dnsProviderIds))
		.groupBy(domains.dnsProviderId);
	for (const row of rows) {
		if (row.dnsProviderId) {
			counts.set(row.dnsProviderId, row.total);
		}
	}
	const panelProviderId = (await getWebServerSettings())?.dnsProviderId;
	if (panelProviderId && dnsProviderIds.includes(panelProviderId)) {
		counts.set(panelProviderId, (counts.get(panelProviderId) ?? 0) + 1);
	}
	return counts;
};

export const countLinkedDomains = async (dnsProviderId: string) =>
	(await countLinkedDomainsByProvider([dnsProviderId])).get(dnsProviderId) ?? 0;
