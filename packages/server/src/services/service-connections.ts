import { db } from "@dokploy/server/db";
import { environments } from "@dokploy/server/db/schema";
import { TRPCError } from "@trpc/server";
import { parse } from "dotenv";
import { eq } from "drizzle-orm";
import { escapeRegExp } from "../utils/escape-reg-exp";

export interface ConnectableService {
	id: string;
	appName: string;
	/** Stack containers are reached at <appName>-<service>, so a prefix counts as a match. */
	isStack?: boolean;
	domains?: string[];
	/** Text that may name other services: variables, build arguments, a compose file. */
	config?: (string | null | undefined)[];
}

export interface ServiceConnection {
	source: string;
	target: string;
}

const mentions = (text: string, name: string, end = "(?![\\w-])") =>
	new RegExp(`(?<![\\w.-])${escapeRegExp(name)}${end}`, "i").test(text);

const STACK_NAME_END = "(?![a-zA-Z0-9])";
/** shop.test.example is another host than shop.test, but a sentence may end in "shop.test." */
const HOST_END = "(?![\\w-]|\\.\\w)";

/** Appends the shared variables a text points at, so a connection string kept in the project still counts. */
const withSharedValues = (
	text: string,
	shared: Record<"project" | "environment", Record<string, string>>,
) => {
	const values = [
		// Not .*?, which takes seconds on a long text full of references that never close.
		...text.matchAll(/\$\{\{(project|environment)\.([^{}]*)\}\}/g),
	].map(
		([, scope, key]) => shared[scope as keyof typeof shared][key ?? ""] ?? "",
	);
	return [text, ...values].join("\n");
};

export const findServiceConnections = (
	services: ConnectableService[],
	sharedEnv: { project?: string | null; environment?: string | null } = {},
): ServiceConnection[] => {
	const shared = {
		project: parse(sharedEnv.project ?? ""),
		environment: parse(sharedEnv.environment ?? ""),
	};
	return services.flatMap((source) => {
		const text = withSharedValues(
			(source.config ?? []).filter(Boolean).join("\n"),
			shared,
		);
		if (!text.trim()) return [];
		return services
			.filter(
				(target) =>
					target.id !== source.id &&
					(mentions(
						text,
						target.appName,
						target.isStack ? STACK_NAME_END : undefined,
					) ||
						target.domains?.some((host) => mentions(text, host, HOST_END))),
			)
			.map((target) => ({ source: source.id, target: target.id }));
	});
};

/** Only ids leave this function: the variables it reads hold secrets. */
export const findEnvironmentConnections = async (
	environmentId: string,
	canAccess: (serviceId: string) => boolean = () => true,
) => {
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
					buildSecrets: true,
				},
				with: { domains: { columns: { host: true } } },
			},
			compose: {
				columns: {
					composeId: true,
					appName: true,
					env: true,
					composeFile: true,
				},
				with: { domains: { columns: { host: true } } },
			},
			postgres: { columns: { appName: true, postgresId: true } },
			mysql: { columns: { appName: true, mysqlId: true } },
			mariadb: { columns: { appName: true, mariadbId: true } },
			mongo: { columns: { appName: true, mongoId: true } },
			redis: { columns: { appName: true, redisId: true } },
			libsql: { columns: { appName: true, libsqlId: true } },
		},
	});
	if (!environment) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Environment not found",
		});
	}

	const services: ConnectableService[] = [
		...environment.applications.map((app) => ({
			id: app.applicationId,
			appName: app.appName,
			domains: app.domains.map((domain) => domain.host),
			config: [app.env, app.buildArgs, app.buildSecrets],
		})),
		...environment.compose.map((stack) => ({
			id: stack.composeId,
			appName: stack.appName,
			isStack: true,
			domains: stack.domains.map((domain) => domain.host),
			config: [stack.env, stack.composeFile],
		})),
		...environment.postgres.map((s) => ({ ...s, id: s.postgresId })),
		...environment.mysql.map((s) => ({ ...s, id: s.mysqlId })),
		...environment.mariadb.map((s) => ({ ...s, id: s.mariadbId })),
		...environment.mongo.map((s) => ({ ...s, id: s.mongoId })),
		...environment.redis.map((s) => ({ ...s, id: s.redisId })),
		...environment.libsql.map((s) => ({ ...s, id: s.libsqlId })),
	];

	return findServiceConnections(
		services.filter((service) => canAccess(service.id)),
		{ project: environment.project.env, environment: environment.env },
	);
};
