import { db } from "@dokploy/server/db";
import { environments } from "@dokploy/server/db/schema";
import { parse as parseEnv } from "dotenv";
import { eq } from "drizzle-orm";
import { parse as parseYaml } from "yaml";
import {
	desiredReplicas,
	type HighAvailabilityReplica,
	listNodes,
	listReplicas,
} from "./high-availability";
import { resolveServiceNetworks } from "./network";

export interface ServiceConnection {
	from: string;
	to: string;
	/** Names of the variables that hold the host, never their values. */
	keys: string[];
}

export interface ConnectionService {
	id: string;
	hosts: string[];
	envs: (string | null)[];
	composeFile?: string;
}

interface SharedVariables {
	project?: string | null;
	environment?: string | null;
}

const escapeRegExp = (value: string) =>
	value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Matches the whole host, so `api-x1` is not found inside `api-x1-worker` or `my.api-x1.com`. */
const hostPattern = (host: string) =>
	new RegExp(
		`(?<![\\w.-])(?:tasks\\.)?${escapeRegExp(host)}(?![\\w-]|\\.\\w)`,
		"i",
	);

/**
 * Resolves references like prepareEnvironmentVariables does, except that it leaves
 * an unknown one as is: one bad variable must not hide the other connections.
 */
const resolveVariables = (env: string | null, shared: SharedVariables) => {
	const own = parseEnv(env ?? "");
	const project = parseEnv(shared.project ?? "");
	const environment = parseEnv(shared.environment ?? "");
	return Object.entries(own).map(([key, value]): [string, string] => [
		key,
		value
			.replace(/\$\{\{project\.(.*?)\}\}/g, (ref, name) => project[name] ?? ref)
			.replace(
				/\$\{\{environment\.(.*?)\}\}/g,
				(ref, name) => environment[name] ?? ref,
			)
			.replace(/\$\{\{(.*?)\}\}/g, (ref, name) => own[name] ?? ref),
	]);
};

const readComposeVariables = (composeFile: string): [string, string][] => {
	let services: unknown;
	try {
		services = parseYaml(composeFile)?.services;
	} catch {
		return [];
	}
	return Object.values(services ?? {}).flatMap((service) => {
		const environment = service?.environment;
		if (Array.isArray(environment)) {
			return environment.map((entry): [string, string] => {
				const [key = "", ...value] = String(entry).split("=");
				return [key, value.join("=")];
			});
		}
		return Object.entries(environment ?? {}).map(
			([key, value]): [string, string] => [key, String(value ?? "")],
		);
	});
};

export const findServiceConnections = (
	services: ConnectionService[],
	shared: SharedVariables = {},
): ServiceConnection[] => {
	const owners = new Map<string, Set<string>>();
	for (const service of services) {
		for (const host of service.hosts) {
			owners.set(host, (owners.get(host) ?? new Set()).add(service.id));
		}
	}
	// Services can share a domain and split it by path, which leaves no single target.
	const targets = [...owners].flatMap(([host, ids]) => {
		const [id] = ids;
		return ids.size === 1 && id ? [{ id, pattern: hostPattern(host) }] : [];
	});

	return services.flatMap((service) => {
		const variables = [
			...service.envs.flatMap((env) => resolveVariables(env, shared)),
			...readComposeVariables(service.composeFile ?? ""),
		];
		const keysByTarget = new Map<string, Set<string>>();
		for (const [key, value] of variables) {
			for (const { id, pattern } of targets) {
				if (id === service.id || !pattern.test(value)) continue;
				keysByTarget.set(id, (keysByTarget.get(id) ?? new Set()).add(key));
			}
		}
		return [...keysByTarget].map(([to, keys]) => ({
			from: service.id,
			to,
			keys: [...keys],
		}));
	});
};

const DATABASE_COLUMNS = { appName: true, env: true } as const;

export const findEnvironmentConnections = async (
	environmentId: string,
	{
		canAccess,
		includeDomains,
	}: { canAccess: (serviceId: string) => boolean; includeDomains: boolean },
) => {
	const domains = { columns: { host: true } } as const;
	const environment = await db.query.environments.findFirst({
		where: eq(environments.environmentId, environmentId),
		columns: { env: true },
		with: {
			project: { columns: { env: true } },
			applications: {
				columns: {
					applicationId: true,
					appName: true,
					env: true,
					buildArgs: true,
				},
				with: { domains },
			},
			compose: {
				columns: {
					composeId: true,
					appName: true,
					env: true,
					composeFile: true,
				},
				with: { domains },
			},
			postgres: { columns: { postgresId: true, ...DATABASE_COLUMNS } },
			mysql: { columns: { mysqlId: true, ...DATABASE_COLUMNS } },
			mariadb: { columns: { mariadbId: true, ...DATABASE_COLUMNS } },
			mongo: { columns: { mongoId: true, ...DATABASE_COLUMNS } },
			redis: { columns: { redisId: true, ...DATABASE_COLUMNS } },
			libsql: { columns: { libsqlId: true, ...DATABASE_COLUMNS } },
		},
	});
	if (!environment) return [];

	const domainHosts = (service: { domains: { host: string }[] }) =>
		includeDomains ? service.domains.map((domain) => domain.host) : [];
	const database = (
		id: string,
		row: { appName: string; env: string | null },
	) => ({
		id,
		hosts: [row.appName],
		envs: [row.env],
	});

	const services: ConnectionService[] = [
		...environment.applications.map((row) => ({
			id: row.applicationId,
			hosts: [row.appName, ...domainHosts(row)],
			envs: [row.env, row.buildArgs],
		})),
		...environment.compose.map((row) => ({
			id: row.composeId,
			hosts: domainHosts(row),
			envs: [row.env],
			composeFile: row.composeFile,
		})),
		...environment.postgres.map((row) => database(row.postgresId, row)),
		...environment.mysql.map((row) => database(row.mysqlId, row)),
		...environment.mariadb.map((row) => database(row.mariadbId, row)),
		...environment.mongo.map((row) => database(row.mongoId, row)),
		...environment.redis.map((row) => database(row.redisId, row)),
		...environment.libsql.map((row) => database(row.libsqlId, row)),
	];

	return findServiceConnections(
		services.filter((service) => canAccess(service.id)),
		{ project: environment.project.env, environment: environment.env },
	);
};

export interface ServiceReplicas {
	serviceId: string;
	desired: number;
	/** Null when Docker could not be reached. */
	tasks: HighAvailabilityReplica[] | null;
	networks: string[];
}

export const findEnvironmentReplicas = async (
	environmentId: string,
	canAccess: (serviceId: string) => boolean,
): Promise<ServiceReplicas[]> => {
	const environment = await db.query.environments.findFirst({
		where: eq(environments.environmentId, environmentId),
		columns: { environmentId: true },
		with: {
			applications: {
				columns: {
					applicationId: true,
					appName: true,
					serverId: true,
					replicas: true,
					modeSwarm: true,
					networkSwarm: true,
					networkIds: true,
					detachDokployNetwork: true,
				},
			},
		},
	});
	const replicated = (environment?.applications ?? []).filter(
		(application) =>
			canAccess(application.applicationId) && desiredReplicas(application) > 1,
	);

	const nodesByServer = new Map<string | null, ReturnType<typeof listNodes>>();
	const nodesOf = (serverId: string | null) => {
		const nodes = nodesByServer.get(serverId) ?? listNodes(serverId);
		nodesByServer.set(serverId, nodes);
		return nodes;
	};

	return Promise.all(
		replicated.map(async (application) => {
			const [tasks, networks] = await Promise.all([
				nodesOf(application.serverId)
					.then((nodes) =>
						listReplicas(application.serverId, application.appName, nodes),
					)
					.catch(() => null),
				resolveServiceNetworks(application),
			]);
			return {
				serviceId: application.applicationId,
				desired: desiredReplicas(application),
				tasks,
				networks: networks.flatMap(({ Target }) => (Target ? [Target] : [])),
			};
		}),
	);
};
