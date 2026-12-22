import { IS_CLOUD } from "@dokploy/server/constants";
import { db } from "@dokploy/server/db";
import {
	applications,
	compose,
	libsql,
	mariadb,
	mongo,
	mysql,
	type ProfileLimits,
	postgres,
	type ResourceLimitField,
	type ResourceLimitServiceType,
	type ResourceLimitValues,
	redis,
	resourceLimitFields,
	resourceLimitProfile,
	server,
} from "@dokploy/server/db/schema";
import {
	checkPermission,
	hasPermission,
	type PermissionCtx,
} from "@dokploy/server/services/permission";
import { hasValidLicense } from "@dokploy/server/services/proprietary/license-key";
import { calculateResources } from "@dokploy/server/utils/docker/utils";
import { getRemoteDocker } from "@dokploy/server/utils/servers/remote-docker";
import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";

export type ResourceProfileRef = {
	name: string;
	limits: ProfileLimits;
};

export const toPositiveInt = (value?: string | null) => {
	const parsed = Number.parseInt(value ?? "", 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const isMemoryField = (field: ResourceLimitField) => field.startsWith("memory");

export const formatResourceValue = (
	field: ResourceLimitField,
	value: number,
) => {
	if (isMemoryField(field)) {
		const mb = value / 1024 / 1024;
		return mb >= 1024
			? `${+(mb / 1024).toFixed(2)} GB`
			: `${+mb.toFixed(0)} MB`;
	}
	return `${+(value / 1e9).toFixed(2)} CPU`;
};

const FIELD_LABELS: Record<ResourceLimitField, string> = {
	memoryLimit: "Memory limit",
	memoryReservation: "Memory reservation",
	cpuLimit: "CPU limit",
	cpuReservation: "CPU reservation",
};

export type ResolvedResources = {
	resources: Required<ResourceLimitValues>;
	adjustments: string[];
};

export const applyProfileLimits = (
	values: ResourceLimitValues,
	caps: ResourceLimitValues | undefined,
	override: boolean,
	profileName: string,
): ResolvedResources => {
	const resources = {
		memoryLimit: values.memoryLimit ?? null,
		memoryReservation: values.memoryReservation ?? null,
		cpuLimit: values.cpuLimit ?? null,
		cpuReservation: values.cpuReservation ?? null,
	};
	const adjustments: string[] = [];
	if (!caps) return { resources, adjustments };

	for (const field of resourceLimitFields) {
		const cap = toPositiveInt(caps[field]);
		if (!cap) continue;
		const current = toPositiveInt(resources[field]);
		if (!current) {
			resources[field] = String(cap);
		} else if (!override && current > cap) {
			resources[field] = String(cap);
			adjustments.push(
				`${FIELD_LABELS[field]} capped to ${formatResourceValue(field, cap)} by resource profile "${profileName}"`,
			);
		}
	}

	for (const [reservation, limit] of [
		["memoryReservation", "memoryLimit"],
		["cpuReservation", "cpuLimit"],
	] as const) {
		const r = toPositiveInt(resources[reservation]);
		const l = toPositiveInt(resources[limit]);
		if (r && l && r > l) resources[reservation] = String(l);
	}

	return { resources, adjustments };
};

export const findResourceProfileForServer = async (
	organizationId: string,
	serverId: string | null | undefined,
): Promise<ResourceProfileRef | null> => {
	if (serverId) {
		const result = await db.query.server.findFirst({
			where: and(
				eq(server.serverId, serverId),
				eq(server.organizationId, organizationId),
			),
			with: { resourceLimitProfile: true },
		});
		return result?.resourceLimitProfile ?? null;
	}
	const profile = await db.query.resourceLimitProfile.findFirst({
		where: and(
			eq(resourceLimitProfile.organizationId, organizationId),
			eq(resourceLimitProfile.appliesToLocalServer, true),
		),
	});
	return profile ?? null;
};

export const findActiveResourceProfile = async (
	organizationId: string,
	serverId: string | null | undefined,
) => {
	const profile = await findResourceProfileForServer(organizationId, serverId);
	if (!profile) return null;
	if (!(await hasValidLicense(organizationId))) return null;
	return profile;
};

export const resolveEffectiveResources = async ({
	organizationId,
	serverId,
	serviceType,
	values,
	override,
}: {
	organizationId: string;
	serverId: string | null | undefined;
	serviceType: ResourceLimitServiceType;
	values: ResourceLimitValues;
	override: boolean;
}): Promise<ResolvedResources> => {
	const profile = await findActiveResourceProfile(organizationId, serverId);
	return applyProfileLimits(
		values,
		profile?.limits[serviceType],
		override,
		profile?.name ?? "",
	);
};

type ServiceWithResources = ResourceLimitValues & {
	serverId: string | null;
	resourceLimitsOverride: boolean;
	environment: { project: { organizationId: string } };
};

export const resolveServiceResources = (
	service: ServiceWithResources,
	serviceType: ResourceLimitServiceType,
) =>
	resolveEffectiveResources({
		organizationId: service.environment.project.organizationId,
		serverId: service.serverId,
		serviceType,
		values: service,
		override: service.resourceLimitsOverride,
	});

export const calculateServiceResources = async (
	service: ServiceWithResources,
	serviceType: ResourceLimitServiceType,
) =>
	calculateResources(
		(await resolveServiceResources(service, serviceType)).resources,
	);

const normalize = (value?: string | null) => value?.trim() || null;

// Only changed fields are checked, so saving other settings never trips over a legacy value.
export const assertResourceLimitsWrite = async (
	ctx: PermissionCtx,
	serviceType: ResourceLimitServiceType,
	current: ResourceLimitValues & {
		serverId: string | null;
		resourceLimitsOverride: boolean;
	},
	input: ResourceLimitValues,
) => {
	const changed = resourceLimitFields.filter(
		(field) =>
			input[field] !== undefined &&
			normalize(input[field]) !== normalize(current[field]),
	);
	if (changed.length === 0) return;
	if (await hasPermission(ctx, { resourceLimits: ["override"] })) return;
	if (!(await hasValidLicense(ctx.session.activeOrganizationId))) return;

	if (current.resourceLimitsOverride) {
		throw new TRPCError({
			code: "FORBIDDEN",
			message:
				"The resource limits of this service were set by an administrator",
		});
	}

	const profile = await findActiveResourceProfile(
		ctx.session.activeOrganizationId,
		current.serverId,
	);
	if (!profile) return;

	const caps = profile.limits[serviceType];
	if (!caps) return;
	for (const field of changed) {
		const cap = toPositiveInt(caps[field]);
		const value = toPositiveInt(input[field]);
		if (cap && value && value > cap) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: `${FIELD_LABELS[field]} exceeds the maximum allowed by the server's resource profile (${profile.name}: ${formatResourceValue(field, cap)})`,
			});
		}
	}
};

export const getComposeResourceCaps = async (composeRow: {
	serverId: string | null;
	resourceLimitsOverride: boolean;
	overrideMemoryLimit: string | null;
	overrideCpuLimit: string | null;
	environment: { project: { organizationId: string } };
}): Promise<{ caps: ResourceLimitValues; source: string } | null> => {
	const organizationId = composeRow.environment.project.organizationId;
	if (composeRow.resourceLimitsOverride) {
		if (!(await hasValidLicense(organizationId))) return null;
		return {
			caps: {
				memoryLimit: composeRow.overrideMemoryLimit,
				cpuLimit: composeRow.overrideCpuLimit,
			},
			source: "administrator override",
		};
	}
	const profile = await findActiveResourceProfile(
		organizationId,
		composeRow.serverId,
	);
	const caps = profile?.limits.compose;
	if (!profile || !caps) return null;
	return { caps, source: `resource profile "${profile.name}"` };
};

// A custom command can use another project or stack name, outside the label limits are enforced on.
export const assertComposeCommandAllowed = async (composeRow: {
	command: string;
	serverId: string | null;
	resourceLimitsOverride: boolean;
	overrideMemoryLimit: string | null;
	overrideCpuLimit: string | null;
	environment: { project: { organizationId: string } };
}) => {
	if (!composeRow.command?.trim()) return;
	const resolved = await getComposeResourceCaps(composeRow);
	if (!resolved?.caps.memoryLimit && !resolved?.caps.cpuLimit) return;
	throw new Error(
		"Custom compose commands are not allowed while resource limits apply to this compose. An administrator can enable the override with no per-container limits to allow them.",
	);
};

const CPU_PERIOD = 100_000;

type ContainerLimits = {
	memory: number;
	memoryReservation: number;
	nanoCpus: number;
	cpuSetAsNanoCpus: boolean;
};

export const readContainerLimits = (hostConfig: {
	Memory?: number;
	MemoryReservation?: number;
	NanoCpus?: number;
	CpuQuota?: number;
	CpuPeriod?: number;
}): ContainerLimits => {
	let nanoCpus = hostConfig.NanoCpus ?? 0;
	if (!nanoCpus && (hostConfig.CpuQuota ?? 0) > 0) {
		const period = hostConfig.CpuPeriod || CPU_PERIOD;
		nanoCpus = Math.round(((hostConfig.CpuQuota as number) / period) * 1e9);
	}
	return {
		memory: hostConfig.Memory ?? 0,
		memoryReservation: hostConfig.MemoryReservation ?? 0,
		nanoCpus,
		cpuSetAsNanoCpus: (hostConfig.NanoCpus ?? 0) > 0,
	};
};

// Docker refuses to switch a container between NanoCpus and CpuQuota, so CPU is written the way it was set.
export const computeContainerUpdate = (
	current: ContainerLimits,
	caps: ResourceLimitValues,
) => {
	const resolved = applyProfileLimits(
		{
			memoryLimit: current.memory ? String(current.memory) : null,
			memoryReservation: current.memoryReservation
				? String(current.memoryReservation)
				: null,
			cpuLimit: current.nanoCpus ? String(current.nanoCpus) : null,
		},
		{
			memoryLimit: caps.memoryLimit,
			memoryReservation: caps.memoryReservation,
			cpuLimit: caps.cpuLimit,
		},
		false,
		"",
	).resources;

	const update: Record<string, number> = {};
	const memory = toPositiveInt(resolved.memoryLimit) ?? 0;
	if (memory !== current.memory) {
		update.Memory = memory;
		update.MemorySwap = memory ? memory * 2 : -1;
	}
	const reservation = toPositiveInt(resolved.memoryReservation) ?? 0;
	if (reservation !== current.memoryReservation) {
		update.MemoryReservation = reservation;
	}
	const nanoCpus = toPositiveInt(resolved.cpuLimit) ?? 0;
	if (nanoCpus !== current.nanoCpus) {
		if (current.cpuSetAsNanoCpus) {
			update.NanoCpus = nanoCpus;
		} else {
			update.CpuPeriod = CPU_PERIOD;
			update.CpuQuota = Math.round((nanoCpus / 1e9) * CPU_PERIOD);
		}
	}
	return Object.keys(update).length > 0 ? update : null;
};

type SwarmResources = {
	Limits?: { MemoryBytes?: number; NanoCPUs?: number; Pids?: number };
	Reservations?: {
		MemoryBytes?: number;
		NanoCPUs?: number;
		GenericResources?: unknown;
	};
};

export const computeSwarmResources = (
	current: SwarmResources | undefined,
	caps: ResourceLimitValues,
): SwarmResources | null => {
	const toValue = (v?: number) => (v ? String(v) : null);
	const { resources } = applyProfileLimits(
		{
			memoryLimit: toValue(current?.Limits?.MemoryBytes),
			memoryReservation: toValue(current?.Reservations?.MemoryBytes),
			cpuLimit: toValue(current?.Limits?.NanoCPUs),
			cpuReservation: toValue(current?.Reservations?.NanoCPUs),
		},
		caps,
		false,
		"",
	);
	const next: SwarmResources = {
		...current,
		Limits: {
			...current?.Limits,
			MemoryBytes: toPositiveInt(resources.memoryLimit) ?? undefined,
			NanoCPUs: toPositiveInt(resources.cpuLimit) ?? undefined,
		},
		Reservations: {
			...current?.Reservations,
			MemoryBytes: toPositiveInt(resources.memoryReservation) ?? undefined,
			NanoCPUs: toPositiveInt(resources.cpuReservation) ?? undefined,
		},
	};
	const same =
		next.Limits?.MemoryBytes === current?.Limits?.MemoryBytes &&
		next.Limits?.NanoCPUs === current?.Limits?.NanoCPUs &&
		next.Reservations?.MemoryBytes === current?.Reservations?.MemoryBytes &&
		next.Reservations?.NanoCPUs === current?.Reservations?.NanoCPUs;
	return same ? null : next;
};

// Applied after deploy to whatever ended up running, so include/extends/-f need no parsing.
export const enforceComposeResourceLimits = async (
	composeRow: Parameters<typeof getComposeResourceCaps>[0] & {
		appName: string;
		composeType: "docker-compose" | "stack";
	},
): Promise<string[]> => {
	const resolved = await getComposeResourceCaps(composeRow);
	if (!resolved) return [];
	const { caps, source } = resolved;
	const docker = await getRemoteDocker(composeRow.serverId);
	const applied: string[] = [];
	const failed: string[] = [];
	const attempt = async (name: string, apply: () => Promise<unknown>) => {
		try {
			await apply();
			applied.push(`${name}: limits applied by ${source}`);
		} catch (error) {
			failed.push(
				`${name}: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	};
	const finish = () => {
		if (failed.length > 0) {
			throw new Error(
				[...applied, "Could not apply resource limits:", ...failed].join("\n"),
			);
		}
		return applied;
	};

	if (composeRow.composeType === "stack") {
		const services = await docker.listServices({
			filters: {
				label: [`com.docker.stack.namespace=${composeRow.appName}`],
			},
		});
		for (const info of services) {
			const spec = info.Spec;
			if (!spec?.TaskTemplate || !info.ID) continue;
			const next = computeSwarmResources(
				spec.TaskTemplate.Resources as SwarmResources | undefined,
				caps,
			);
			if (!next) continue;
			const service = docker.getService(info.ID);
			const update = (version?: number) =>
				service.update({
					version,
					...spec,
					TaskTemplate: { ...spec.TaskTemplate, Resources: next },
				});
			await attempt(spec.Name ?? info.ID, async () => {
				try {
					await update(info.Version?.Index);
				} catch (error) {
					// The rollout started by stack deploy can bump the version first.
					if (!String(error).includes("out of sequence")) throw error;
					const fresh = await service.inspect();
					await update(fresh.Version?.Index);
				}
			});
		}
		return finish();
	}

	const containers = await docker.listContainers({
		all: true,
		filters: {
			label: [`com.docker.compose.project=${composeRow.appName}`],
		},
	});
	for (const info of containers) {
		const container = docker.getContainer(info.Id);
		const inspect = await container.inspect().catch((error) => {
			// Removed between list and inspect, e.g. a --rm one-off.
			if ((error as { statusCode?: number }).statusCode === 404) return null;
			throw error;
		});
		if (!inspect) continue;
		const update = computeContainerUpdate(
			readContainerLimits(inspect.HostConfig),
			caps,
		);
		if (!update) continue;
		await attempt(inspect.Name.replace(/^\//, ""), () =>
			container.update(update),
		);
	}
	return finish();
};

const SERVICE_TABLES = {
	application: { table: applications, idColumn: applications.applicationId },
	compose: { table: compose, idColumn: compose.composeId },
	postgres: { table: postgres, idColumn: postgres.postgresId },
	mysql: { table: mysql, idColumn: mysql.mysqlId },
	mariadb: { table: mariadb, idColumn: mariadb.mariadbId },
	mongo: { table: mongo, idColumn: mongo.mongoId },
	redis: { table: redis, idColumn: redis.redisId },
	libsql: { table: libsql, idColumn: libsql.libsqlId },
} as const;

export const getResourceProfileForService = async (
	ctx: PermissionCtx,
	row: {
		serverId: string | null;
		resourceLimitsOverride: boolean;
		overrideMemoryLimit?: string | null;
		overrideCpuLimit?: string | null;
		environment: { project: { organizationId: string } };
	},
	type: ResourceLimitServiceType,
) => {
	const profile = await findActiveResourceProfile(
		row.environment.project.organizationId,
		row.serverId,
	);
	return {
		profileName: profile?.name ?? null,
		limits: profile?.limits[type] ?? null,
		resourceLimitsOverride: row.resourceLimitsOverride,
		overrideMemoryLimit: row.overrideMemoryLimit ?? null,
		overrideCpuLimit: row.overrideCpuLimit ?? null,
		canOverride: await hasPermission(ctx, { resourceLimits: ["override"] }),
	};
};

export const setResourceLimitsOverride = async (
	ctx: PermissionCtx,
	{
		id,
		type,
		enabled,
		memoryLimit,
		cpuLimit,
	}: {
		id: string;
		type: ResourceLimitServiceType;
		enabled: boolean;
		memoryLimit: string | null;
		cpuLimit: string | null;
	},
) => {
	await checkPermission(ctx, { resourceLimits: ["override"] });
	if (!(await hasValidLicense(ctx.session.activeOrganizationId))) {
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "Valid enterprise license required",
		});
	}
	const { table, idColumn } = SERVICE_TABLES[type];
	const values: Record<string, unknown> = { resourceLimitsOverride: enabled };
	if (type === "compose") {
		values.overrideMemoryLimit = enabled ? memoryLimit : null;
		values.overrideCpuLimit = enabled ? cpuLimit : null;
	}
	const updated = await db
		.update(table as typeof compose)
		.set(values)
		.where(eq(idColumn as typeof compose.composeId, id))
		.returning();
	if (updated.length === 0) {
		throw new TRPCError({ code: "NOT_FOUND", message: "Service not found" });
	}
};

export const findResourceLimitProfiles = async (organizationId: string) => {
	const profiles = await db.query.resourceLimitProfile.findMany({
		where: eq(resourceLimitProfile.organizationId, organizationId),
		orderBy: (t, { asc }) => [asc(t.name)],
	});
	const servers = await db.query.server.findMany({
		where: eq(server.organizationId, organizationId),
		columns: { resourceLimitProfileId: true },
	});
	return profiles.map((profile) => ({
		...profile,
		serverCount:
			servers.filter(
				(s) => s.resourceLimitProfileId === profile.resourceLimitProfileId,
			).length + (profile.appliesToLocalServer ? 1 : 0),
	}));
};

export const findResourceLimitProfileById = async (
	organizationId: string,
	resourceLimitProfileId: string,
) => {
	const profile = await db.query.resourceLimitProfile.findFirst({
		where: and(
			eq(resourceLimitProfile.resourceLimitProfileId, resourceLimitProfileId),
			eq(resourceLimitProfile.organizationId, organizationId),
		),
	});
	if (!profile) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Resource profile not found",
		});
	}
	return profile;
};

const handleUniqueName = (error: unknown): never => {
	const cause = (error as { cause?: { code?: string } })?.cause;
	if (
		(error as { code?: string })?.code === "23505" ||
		cause?.code === "23505"
	) {
		throw new TRPCError({
			code: "CONFLICT",
			message: "A resource profile with this name already exists",
		});
	}
	throw error;
};

export const createResourceLimitProfile = async (
	organizationId: string,
	input: { name: string; limits: ProfileLimits },
) => {
	const [created] = await db
		.insert(resourceLimitProfile)
		.values({ organizationId, name: input.name, limits: input.limits })
		.returning()
		.catch(handleUniqueName);
	return created;
};

export const updateResourceLimitProfile = async (
	organizationId: string,
	input: {
		resourceLimitProfileId: string;
		name: string;
		limits: ProfileLimits;
	},
) => {
	await findResourceLimitProfileById(
		organizationId,
		input.resourceLimitProfileId,
	);
	const [updated] = await db
		.update(resourceLimitProfile)
		.set({ name: input.name, limits: input.limits })
		.where(
			eq(
				resourceLimitProfile.resourceLimitProfileId,
				input.resourceLimitProfileId,
			),
		)
		.returning()
		.catch(handleUniqueName);
	return updated;
};

export const removeResourceLimitProfile = async (
	organizationId: string,
	resourceLimitProfileId: string,
) => {
	await findResourceLimitProfileById(organizationId, resourceLimitProfileId);
	await db
		.delete(resourceLimitProfile)
		.where(
			eq(resourceLimitProfile.resourceLimitProfileId, resourceLimitProfileId),
		);
};

export const assignResourceLimitProfile = async (
	organizationId: string,
	{
		serverId,
		resourceLimitProfileId,
	}: { serverId: string | null; resourceLimitProfileId: string | null },
) => {
	if (resourceLimitProfileId) {
		await findResourceLimitProfileById(organizationId, resourceLimitProfileId);
	}
	if (!serverId && IS_CLOUD) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Cloud has no local server",
		});
	}
	if (serverId) {
		const target = await db.query.server.findFirst({
			where: and(
				eq(server.serverId, serverId),
				eq(server.organizationId, organizationId),
			),
		});
		if (!target) {
			throw new TRPCError({ code: "NOT_FOUND", message: "Server not found" });
		}
		await db
			.update(server)
			.set({ resourceLimitProfileId })
			.where(eq(server.serverId, serverId));
		return;
	}
	await db.transaction(async (tx) => {
		await tx
			.update(resourceLimitProfile)
			.set({ appliesToLocalServer: false })
			.where(
				and(
					eq(resourceLimitProfile.organizationId, organizationId),
					eq(resourceLimitProfile.appliesToLocalServer, true),
				),
			);
		if (resourceLimitProfileId) {
			await tx
				.update(resourceLimitProfile)
				.set({ appliesToLocalServer: true })
				.where(
					eq(
						resourceLimitProfile.resourceLimitProfileId,
						resourceLimitProfileId,
					),
				);
		}
	});
};

export const findResourceLimitServers = async (organizationId: string) => {
	const remote = await db.query.server.findMany({
		where: and(
			eq(server.organizationId, organizationId),
			eq(server.serverType, "deploy"),
		),
		columns: {
			serverId: true,
			name: true,
			ipAddress: true,
			resourceLimitProfileId: true,
		},
		orderBy: (t, { asc }) => [asc(t.name)],
	});
	const local = await db.query.resourceLimitProfile.findFirst({
		where: and(
			eq(resourceLimitProfile.organizationId, organizationId),
			eq(resourceLimitProfile.appliesToLocalServer, true),
		),
		columns: { resourceLimitProfileId: true },
	});
	return {
		localResourceLimitProfileId: local?.resourceLimitProfileId ?? null,
		servers: remote,
	};
};
