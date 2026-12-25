import { db } from "@dokploy/server/db";
import { environments } from "@dokploy/server/db/schema";
import { parse as parseEnv } from "dotenv";
import { eq } from "drizzle-orm";
import { parse as parseYaml } from "yaml";
import type { ComposeSpecification } from "../utils/docker/types";
import { resolveVariableReferences } from "../utils/docker/utils";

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

type Variable = [key: string, value: string];

interface SharedVariables {
	project?: string | null;
	environment?: string | null;
}

const SEPARATORS = /(?::-|[\s,;|"'`<>{}[\]()])+/;

/** Lists the hosts in a value, whether it is a bare host, a URL or a connection string. */
const readHosts = (value: string) =>
	value.split(SEPARATORS).flatMap((token) => {
		const [, scheme, rest = ""] =
			token.match(/^(?:[\w.-]+=)?([a-z][\w+.:-]*:\/\/)?(.*)$/i) ?? [];
		const authority = rest.split(/[/?#]/, 1)[0] ?? "";
		const afterUser = rest.slice(rest.lastIndexOf("@") + 1);
		const candidates = [
			...(scheme || !rest.includes("@")
				? [authority.slice(authority.lastIndexOf("@") + 1)]
				: []),
			// Without a scheme, a domain after the @ is an email address. A password can also hold a slash.
			...(rest.includes("@") && !readHost(afterUser).includes(".")
				? [afterUser]
				: []),
		];
		return candidates.map(readHost);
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

const readComposeVariables = (composeFile: string): Variable[] => {
	let services: ComposeSpecification["services"];
	try {
		services = parseYaml(composeFile, {
			maxAliasCount: 10000,
			merge: true,
		})?.services;
	} catch {
		return [];
	}
	return Object.values(services ?? {}).flatMap((service) => {
		const environment = service?.environment;
		if (Array.isArray(environment)) {
			return environment.map((entry): Variable => {
				const [key = "", ...value] = String(entry).split("=");
				return [key, value.join("=")];
			});
		}
		return Object.entries(environment ?? {}).map(
			([key, value]): Variable => [key, String(value ?? "")],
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
			const key = host.toLowerCase();
			owners.set(key, (owners.get(key) ?? new Set()).add(service.id));
		}
	}

	return services.flatMap((service) => {
		const variables = [
			...service.envs.flatMap((env) => readVariables(env, shared)),
			...readComposeVariables(service.composeFile ?? ""),
		];
		const keysByTarget = new Map<string, Set<string>>();
		for (const [key, value] of variables) {
			if (ALLOWED_CALLERS.test(key)) continue;
			for (const host of readHosts(value)) {
				// Services can share a domain and split it by path, which leaves no single target.
				const [target, ...others] = owners.get(host) ?? [];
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

const DATABASE_COLUMNS = { appName: true, env: true } as const;

export const findEnvironmentConnections = async (
	environmentId: string,
	{
		canAccess,
		includeDomains,
	}: { canAccess: (serviceId: string) => boolean; includeDomains: boolean },
) => {
	const domains = { columns: { host: true, enabled: true } } as const;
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
					env: true,
					sourceType: true,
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

	const domainHosts = (service: {
		domains: { host: string; enabled: boolean }[];
	}) =>
		includeDomains
			? service.domains.filter((d) => d.enabled).map((d) => d.host)
			: [];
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
			// Compose files from Git are only read when they are deployed.
			composeFile: row.sourceType === "raw" ? row.composeFile : undefined,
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
