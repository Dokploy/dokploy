import { db } from "@dokploy/server/db";
import {
	type AgentContainerMetrics,
	environments,
} from "@dokploy/server/db/schema";
import { eq } from "drizzle-orm";
import { IS_CLOUD } from "../constants";
import { belongsToService, getAgentLatestContainers } from "./agent-metrics";
import { getVolumesSize } from "./docker-volume";

/** The agent reports every minute, so anything older means it stopped. */
const STALE_AFTER_MS = 5 * 60 * 1000;
const VOLUME_SIZES_TTL_MS = 10 * 60 * 1000;
/** An empty answer can be a server that was unreachable for a moment. */
const EMPTY_SIZES_TTL_MS = 60 * 1000;

interface EnvironmentService {
	id: string;
	appName: string;
	serverId: string | null;
	volumeNames: string[];
}

type CanAccess = (serviceId: string) => boolean;

const serviceColumns = { appName: true, serverId: true } as const;
const withMounts = {
	mounts: { columns: { type: true, volumeName: true } },
} as const;

const findEnvironmentServices = async (
	environmentId: string,
	canAccess: CanAccess,
): Promise<EnvironmentService[]> => {
	const environment = await db.query.environments.findFirst({
		where: eq(environments.environmentId, environmentId),
		columns: { environmentId: true },
		with: {
			applications: {
				columns: { applicationId: true, ...serviceColumns },
				with: withMounts,
			},
			compose: {
				columns: { composeId: true, ...serviceColumns },
				with: withMounts,
			},
			postgres: {
				columns: { postgresId: true, ...serviceColumns },
				with: withMounts,
			},
			mysql: {
				columns: { mysqlId: true, ...serviceColumns },
				with: withMounts,
			},
			mariadb: {
				columns: { mariadbId: true, ...serviceColumns },
				with: withMounts,
			},
			mongo: {
				columns: { mongoId: true, ...serviceColumns },
				with: withMounts,
			},
			redis: {
				columns: { redisId: true, ...serviceColumns },
				with: withMounts,
			},
			libsql: {
				columns: { libsqlId: true, ...serviceColumns },
				with: withMounts,
			},
		},
	});
	if (!environment) return [];

	return [
		...environment.applications.map((s) => ({ ...s, id: s.applicationId })),
		...environment.compose.map((s) => ({ ...s, id: s.composeId })),
		...environment.postgres.map((s) => ({ ...s, id: s.postgresId })),
		...environment.mysql.map((s) => ({ ...s, id: s.mysqlId })),
		...environment.mariadb.map((s) => ({ ...s, id: s.mariadbId })),
		...environment.mongo.map((s) => ({ ...s, id: s.mongoId })),
		...environment.redis.map((s) => ({ ...s, id: s.redisId })),
		...environment.libsql.map((s) => ({ ...s, id: s.libsqlId })),
	]
		.filter(({ id, serverId }) => canAccess(id) && (serverId || !IS_CLOUD))
		.map(({ id, appName, serverId, mounts }) => ({
			id,
			appName,
			serverId,
			// One volume can be mounted at several paths.
			volumeNames: [
				...new Set(
					mounts.flatMap((mount) =>
						mount.type === "volume" && mount.volumeName
							? [mount.volumeName]
							: [],
					),
				),
			],
		}));
};

const loadPerServer = async <T>(
	services: EnvironmentService[],
	load: (serverId: string | null) => Promise<T>,
) => {
	const serverIds = [...new Set(services.map((s) => s.serverId))];
	return new Map(
		await Promise.all(
			serverIds.map(async (id) => [id, await load(id)] as const),
		),
	);
};

export const sumContainers = (
	containers: AgentContainerMetrics[],
	appName: string,
) => {
	const own = containers.filter((c) => belongsToService(c, appName));
	if (own.length === 0) return undefined;
	return {
		cpu: own.reduce((sum, c) => sum + c.cpu, 0),
		memUsed: own.reduce((sum, c) => sum + c.memUsed, 0),
	};
};

/** What each service used in the last report. Services without a recent one are left out. */
export const findEnvironmentUsage = async (
	environmentId: string,
	canAccess: CanAccess = () => true,
) => {
	const services = await findEnvironmentServices(environmentId, canAccess);
	const reports = await loadPerServer(services, getAgentLatestContainers);
	return services.flatMap(({ id, appName, serverId }) => {
		const report = reports.get(serverId);
		if (!report?.timestamp || Date.now() - report.timestamp > STALE_AFTER_MS) {
			return [];
		}
		const usage = sumContainers(report.containers, appName);
		return usage ? [{ id, ...usage }] : [];
	});
};

const SIZE_UNITS: Record<string, number> = {
	b: 1,
	kb: 1e3,
	mb: 1e6,
	gb: 1e9,
	tb: 1e12,
};

/** Docker prints sizes like "48.12MB", and "N/A" when it can't tell. */
export const parseDockerSize = (size: string | null) => {
	const [, value, unit] = size?.match(/^([\d.]+)\s*([a-z]+)$/i) ?? [];
	const factor = SIZE_UNITS[unit?.toLowerCase() ?? ""];
	return value && factor ? Number(value) * factor : undefined;
};

type VolumeSizes = Map<string, number>;

const volumeSizes = new Map<
	string | null,
	{ expiresAt: number; sizes: Promise<VolumeSizes> }
>();

// Docker measures every volume of the server each time, which takes long on a full disk.
const getCachedVolumeSizes = (serverId: string | null) => {
	const cached = volumeSizes.get(serverId);
	if (cached && cached.expiresAt > Date.now()) return cached.sizes;

	const entry = {
		expiresAt: Number.POSITIVE_INFINITY,
		sizes: getVolumesSize(serverId ?? undefined).then((volumes) => {
			const sizes: VolumeSizes = new Map();
			for (const { name, size } of volumes) {
				const bytes = parseDockerSize(size);
				if (bytes !== undefined) sizes.set(name, bytes);
			}
			entry.expiresAt =
				Date.now() + (sizes.size ? VOLUME_SIZES_TTL_MS : EMPTY_SIZES_TTL_MS);
			return sizes;
		}),
	};
	volumeSizes.set(serverId, entry);
	return entry.sizes;
};

/** Total size in bytes of the Docker volumes of each service. */
export const findEnvironmentVolumeSizes = async (
	environmentId: string,
	canAccess: CanAccess = () => true,
) => {
	const services = (
		await findEnvironmentServices(environmentId, canAccess)
	).filter((service) => service.volumeNames.length > 0);
	const sizes = await loadPerServer(services, getCachedVolumeSizes);
	return services.flatMap(({ id, serverId, volumeNames }) => {
		const known = volumeNames.flatMap(
			(name) => sizes.get(serverId)?.get(name) ?? [],
		);
		return known.length
			? [{ id, size: known.reduce((sum, size) => sum + size, 0) }]
			: [];
	});
};
