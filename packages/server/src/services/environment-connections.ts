import { db } from "@dokploy/server/db";
import { environments } from "@dokploy/server/db/schema";
import { parse as parseEnv } from "dotenv";
import { eq } from "drizzle-orm";
import {
	type ComposeSource,
	createBudget,
	interpolateCompose,
	joinFlags,
	readCompose,
} from "../utils/docker/compose/connections";
import { resolveVariableReferences } from "../utils/docker/utils";

export interface ServiceConnection {
	from: string;
	to: string;
	/** Names of the variables that hold the host, never their values. */
	keys: string[];
}

export interface ConnectionService {
	id: string;
	serverId?: string | null;
	/** Names on the Docker networks of its server. */
	hosts: string[];
	/** Reachable from any server. */
	domains?: string[];
	envs: (string | null)[];
	command?: string;
	compose?: ComposeSource;
}

type Variable = [key: string, value: string];

interface SharedVariables {
	project?: string | null;
	environment?: string | null;
}

const SEPARATORS = /[\s,;|"'`<>{}[\]()]+/;

const ADDRESS_KEY = /HOST|SERVER|ADDR|URL|URI|ENDPOINT|BROKER/i;

/** Lists the hosts in a value, whether it is a bare host, a URL or a connection string. */
const readHosts = ([key, value]: Variable) =>
	value.split(SEPARATORS).flatMap((token) => {
		const [, prefix = "", scheme, rest = ""] =
			token.match(/^(?:([\w.-]+)=)?([a-z][\w+.:-]*:\/\/)?(.*)$/i) ?? [];
		if (ALLOWED_CALLERS.test(prefix)) return [];
		const authority = rest.split(/[/?#]/, 1)[0] ?? "";
		// In a URL, an @ after the first slash belongs to the path, unless a password holds that slash.
		const hasUser =
			rest.includes("@") &&
			(!scheme || (!authority.includes("@") && /:(?!\d+$)/.test(authority)));
		const afterUser = rest.slice(rest.lastIndexOf("@") + 1);
		const candidates = [
			...(scheme || !hasUser
				? [authority.slice(authority.lastIndexOf("@") + 1)]
				: []),
			// Without a scheme, a domain after the @ is an email address. A password can also hold a slash.
			...(hasUser && !readHost(afterUser).includes(".") ? [afterUser] : []),
		];
		const isAddress =
			!!scheme ||
			hasUser ||
			/^[^:]+:\d{3,5}$/.test(authority) ||
			ADDRESS_KEY.test(prefix || key);
		return candidates.flatMap((address) => {
			const host = readHost(address);
			return host ? [{ host, isAddress }] : [];
		});
	});

const readHost = (address: string) =>
	(address.split(/[:/?#]/, 1)[0] ?? "")
		.toLowerCase()
		.replace(/^tasks\./, "")
		.replace(/\.$/, "");

/** These list who may call the service, which is the opposite of what it depends on. */
const ALLOWED_CALLERS = /CORS|ORIGIN|ALLOWED/i;

const readVariables = (env: string | null, shared: SharedVariables) => {
	const variables = {
		service: parseEnv(env ?? ""),
		project: parseEnv(shared.project ?? ""),
		environment: parseEnv(shared.environment ?? ""),
	};
	// One unknown reference must not hide the other connections, so it is left as is.
	return Object.entries(variables.service).map(
		([key, value]): Variable => [
			key,
			resolveVariableReferences(
				value,
				variables,
				(_scope, _ref, match) => match,
			),
		],
	);
};

const onServer = (serverId: string | null | undefined, host: string) =>
	`${serverId ?? ""}/${host.toLowerCase()}`;

export const findServiceConnections = (
	services: ConnectionService[],
	shared: SharedVariables = {},
): ServiceConnection[] => {
	const owners = new Map<string, Set<string>>();
	const commonNames = new Set<string>();
	const composes = new Map(
		services.flatMap(({ id, compose }) => {
			if (!compose) return [];
			const budget = createBudget();
			return [[id, { ...readCompose(compose, budget), budget }]];
		}),
	);
	const addOwner = (key: string, id: string) =>
		owners.set(key, (owners.get(key) ?? new Set()).add(id));
	for (const { id, serverId, hosts, domains = [] } of services) {
		const { hosts: composeHosts = [], names = [] } = composes.get(id) ?? {};
		for (const host of [...hosts, ...composeHosts, ...names]) {
			addOwner(onServer(serverId, host), id);
		}
		for (const domain of domains) addOwner(domain.toLowerCase(), id);
		for (const name of names) commonNames.add(onServer(serverId, name));
	}

	return services.flatMap((service) => {
		const variables = service.envs.flatMap((env) => readVariables(env, shared));
		if (service.command) {
			variables.push(["command", joinFlags(service.command)]);
		}
		const compose = composes.get(service.id);
		if (compose) {
			const env: Record<string, string> = {};
			for (const variable of variables) {
				variable[1] = interpolateCompose(variable[1], env, compose.budget);
				env[variable[0]] = variable[1];
			}
			for (const [key, value] of compose.variables) {
				variables.push([key, interpolateCompose(value, env, compose.budget)]);
			}
		}

		const keysByTarget = new Map<string, Set<string>>();
		for (const variable of variables) {
			const [key] = variable;
			if (ALLOWED_CALLERS.test(key)) continue;
			for (const { host, isAddress } of readHosts(variable)) {
				// CACHE_DRIVER=redis names a driver, not the service called redis.
				const internal = onServer(service.serverId, host);
				if (
					commonNames.has(internal) &&
					(!isAddress || compose?.isLocalName(host))
				) {
					continue;
				}
				// Services can share a domain and split it by path, which leaves no single target.
				const [target, ...others] = new Set([
					...(owners.get(internal) ?? []),
					...(owners.get(host) ?? []),
				]);
				if (!target || others.length > 0 || target === service.id) continue;
				keysByTarget.set(
					target,
					(keysByTarget.get(target) ?? new Set()).add(key),
				);
			}
		}
		return [...keysByTarget].map(([to, keys]) => ({
			from: service.id,
			to,
			keys: [...keys],
		}));
	});
};

const DATABASE_COLUMNS = { appName: true, serverId: true, env: true } as const;

export const findEnvironmentConnections = async (
	environmentId: string,
	{
		canAccess,
		includeDomains,
	}: { canAccess: (serviceId: string) => boolean; includeDomains: boolean },
) => {
	const domains = {
		columns: { host: true, enabled: true, serviceName: true },
	} as const;
	const environment = await db.query.environments.findFirst({
		where: eq(environments.environmentId, environmentId),
		columns: { env: true },
		with: {
			project: { columns: { env: true } },
			applications: {
				columns: {
					applicationId: true,
					appName: true,
					serverId: true,
					env: true,
					buildArgs: true,
					command: true,
					args: true,
				},
				with: { domains },
			},
			compose: {
				columns: {
					composeId: true,
					appName: true,
					serverId: true,
					env: true,
					sourceType: true,
					composeType: true,
					composeFile: true,
					randomize: true,
					suffix: true,
					isolatedDeployment: true,
					serviceNetworks: true,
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

	const domainHosts = (service: {
		domains: { host: string; enabled: boolean }[];
	}) =>
		includeDomains
			? service.domains.filter((d) => d.enabled).map((d) => d.host)
			: [];
	const database = (
		id: string,
		row: { appName: string; serverId: string | null; env: string | null },
	) => ({
		id,
		serverId: row.serverId,
		hosts: [row.appName],
		envs: [row.env],
	});

	const services: ConnectionService[] = [
		...environment.applications.map((row) => ({
			id: row.applicationId,
			serverId: row.serverId,
			hosts: [row.appName],
			domains: domainHosts(row),
			envs: [row.env, row.buildArgs],
			command: [row.command, ...(row.args ?? [])].filter(Boolean).join(" "),
		})),
		...environment.compose.map((row) => ({
			id: row.composeId,
			serverId: row.serverId,
			hosts: [],
			domains: domainHosts(row),
			envs: [row.env],
			compose: row,
		})),
		...environment.postgres.map((row) => database(row.postgresId, row)),
		...environment.mysql.map((row) => database(row.mysqlId, row)),
		...environment.mariadb.map((row) => database(row.mariadbId, row)),
		...environment.mongo.map((row) => database(row.mongoId, row)),
		...environment.redis.map((row) => database(row.redisId, row)),
		...environment.libsql.map((row) => database(row.libsqlId, row)),
	];

	return findServiceConnections(services, {
		project: environment.project.env,
		environment: environment.env,
	}).filter(({ from, to }) => canAccess(from) && canAccess(to));
};
