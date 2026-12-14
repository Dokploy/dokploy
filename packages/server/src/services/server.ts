import { IS_CLOUD } from "@dokploy/server/constants";
import { db } from "@dokploy/server/db";
import {
	type apiCreateServer,
	member,
	organization,
	server,
} from "@dokploy/server/db/schema";
import { isNotCloudServer } from "@dokploy/server/services/cloud-server";
import { hasValidLicense } from "@dokploy/server/services/proprietary/license-key";
import { getWebServerSettings } from "@dokploy/server/services/web-server-settings";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import type { z } from "zod";

export type Server = typeof server.$inferSelect;

export const createServer = async (
	input: z.infer<typeof apiCreateServer>,
	organizationId: string,
) => {
	const newServer = await db
		.insert(server)
		.values({
			...input,
			organizationId: organizationId,
			createdAt: new Date().toISOString(),
		} as typeof server.$inferInsert)
		.returning()
		.then((value) => value[0]);

	if (!newServer) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Error creating the server",
		});
	}

	return newServer;
};

export const findServerById = async (serverId: string) => {
	const currentServer = await db.query.server.findFirst({
		where: eq(server.serverId, serverId),
		with: {
			deployments: true,
			sshKey: true,
		},
	});
	if (!currentServer) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Server not found",
		});
	}
	return currentServer;
};

/**
 * Removes the SSH private key material from a server record before it is sent
 * to a client. `findServerById` eagerly loads the `sshKey` relation (needed for
 * server-side SSH operations), but the private key must never leave the server:
 * no client feature consumes it, and returning it exposed it to any member with
 * only `server:read`. Server-side callers keep using `findServerById` directly.
 */
export const redactServerSshKey = <
	T extends { sshKey?: { privateKey: string } | null },
>(
	serverRecord: T,
): T => {
	if (!serverRecord.sshKey) {
		return serverRecord;
	}
	return {
		...serverRecord,
		sshKey: { ...serverRecord.sshKey, privateKey: "" },
	};
};

export const findServersByUserId = async (userId: string) => {
	const orgs = await db.query.organization.findMany({
		where: eq(organization.ownerId, userId),
		with: {
			servers: true,
		},
	});

	const servers = orgs.flatMap((org) => org.servers);

	return servers;
};

export const hasServers = async (organizationId: string) => {
	const record = await db.query.server.findFirst({
		where: eq(server.organizationId, organizationId),
		columns: { serverId: true },
	});
	return !!record;
};

export const findPlanServersByUserId = async (userId: string) => {
	const orgs = await db.query.organization.findMany({
		where: eq(organization.ownerId, userId),
		with: {
			servers: { where: isNotCloudServer() },
		},
	});

	return orgs.flatMap((org) => org.servers);
};

export const findServersByOrganizationForVectorAgent = async (
	organizationId: string,
) => {
	return await db.query.server.findMany({
		where: and(
			eq(server.organizationId, organizationId),
			isNotNull(server.sshKeyId),
			eq(server.serverType, "deploy"),
		),
		columns: {
			serverId: true,
			name: true,
			ipAddress: true,
			telemetryProviderIds: true,
		},
		orderBy: [desc(server.createdAt)],
	});
};

export const setServerProviderIds = async (serverId: string, ids: string[]) => {
	const [updated] = await db
		.update(server)
		.set({ telemetryProviderIds: ids })
		.where(eq(server.serverId, serverId))
		.returning();
	return updated ?? null;
};

export const deleteServer = async (serverId: string) => {
	const currentServer = await db
		.delete(server)
		.where(eq(server.serverId, serverId))
		.returning()
		.then((value) => value[0]);

	return currentServer;
};

export const haveActiveServices = async (serverId: string) => {
	const currentServer = await db.query.server.findFirst({
		where: eq(server.serverId, serverId),
		columns: { serverId: true },
		with: {
			applications: { columns: { applicationId: true } },
			compose: { columns: { composeId: true } },
			libsql: { columns: { libsqlId: true } },
			mariadb: { columns: { mariadbId: true } },
			mongo: { columns: { mongoId: true } },
			mysql: { columns: { mysqlId: true } },
			postgres: { columns: { postgresId: true } },
			redis: { columns: { redisId: true } },
		},
	});

	if (!currentServer) {
		return false;
	}

	const total =
		currentServer?.applications?.length +
		currentServer?.compose?.length +
		currentServer?.libsql?.length +
		currentServer?.mariadb?.length +
		currentServer?.mongo?.length +
		currentServer?.mysql?.length +
		currentServer?.postgres?.length +
		currentServer?.redis?.length;

	if (total === 0) {
		return false;
	}

	return true;
};

export const SERVICE_TYPES_BY_SERVER = [
	{ type: "application", relation: "applications", idColumn: "applicationId" },
	{ type: "compose", relation: "compose", idColumn: "composeId" },
	{ type: "postgres", relation: "postgres", idColumn: "postgresId" },
	{ type: "mysql", relation: "mysql", idColumn: "mysqlId" },
	{ type: "mariadb", relation: "mariadb", idColumn: "mariadbId" },
	{ type: "mongo", relation: "mongo", idColumn: "mongoId" },
	{ type: "redis", relation: "redis", idColumn: "redisId" },
	{ type: "libsql", relation: "libsql", idColumn: "libsqlId" },
] as const;

export interface ServerService {
	id: string;
	type: (typeof SERVICE_TYPES_BY_SERVER)[number]["type"];
	name: string;
	projectId: string;
	environmentId: string;
	url: string;
}

export const getServicesByServerId = async (
	serverId: string,
): Promise<ServerService[]> => {
	const currentServer = await db.query.server.findFirst({
		where: eq(server.serverId, serverId),
		columns: { serverId: true },
		with: {
			applications: {
				columns: { applicationId: true, name: true },
				with: { environment: { with: { project: true } } },
			},
			compose: {
				columns: { composeId: true, name: true },
				with: { environment: { with: { project: true } } },
			},
			postgres: {
				columns: { postgresId: true, name: true },
				with: { environment: { with: { project: true } } },
			},
			mysql: {
				columns: { mysqlId: true, name: true },
				with: { environment: { with: { project: true } } },
			},
			mariadb: {
				columns: { mariadbId: true, name: true },
				with: { environment: { with: { project: true } } },
			},
			mongo: {
				columns: { mongoId: true, name: true },
				with: { environment: { with: { project: true } } },
			},
			redis: {
				columns: { redisId: true, name: true },
				with: { environment: { with: { project: true } } },
			},
			libsql: {
				columns: { libsqlId: true, name: true },
				with: { environment: { with: { project: true } } },
			},
		},
	});

	if (!currentServer) {
		return [];
	}

	const services: ServerService[] = [];

	for (const { type, relation, idColumn } of SERVICE_TYPES_BY_SERVER) {
		const rows = currentServer[relation as keyof typeof currentServer] as Array<
			Record<string, any>
		>;

		for (const row of rows) {
			const projectId = row.environment.project.projectId as string;
			const environmentId = row.environment.environmentId as string;

			services.push({
				id: row[idColumn],
				type,
				name: row.name,
				projectId,
				environmentId,
				url: `/dashboard/project/${projectId}/environment/${environmentId}/services/${type}/${row[idColumn]}`,
			});
		}
	}

	return services;
};

export const updateServerById = async (
	serverId: string,
	serverData: Partial<Server>,
) => {
	const result = await db
		.update(server)
		.set({
			...serverData,
		})
		.where(eq(server.serverId, serverId))
		.returning()
		.then((res) => res[0]);

	return result;
};

export const getAllServers = async () => {
	const servers = await db.query.server.findMany();
	return servers;
};

export const findServerInOrganization = async (
	serverId: string,
	organizationId: string,
) => {
	const currentServer = await findServerById(serverId);
	if (currentServer.organizationId !== organizationId) {
		throw new TRPCError({
			code: "UNAUTHORIZED",
			message: "You are not authorized to access this server",
		});
	}
	return currentServer;
};

export const getAccessibleServerIds = async (session: {
	userId: string;
	activeOrganizationId: string;
}): Promise<Set<string>> => {
	const { userId, activeOrganizationId } = session;

	const allOrgServers = await db.query.server.findMany({
		where: eq(server.organizationId, activeOrganizationId),
		columns: {
			serverId: true,
		},
	});

	const memberRecord = await db.query.member.findFirst({
		where: and(
			eq(member.userId, userId),
			eq(member.organizationId, activeOrganizationId),
		),
		columns: { accessedServers: true, role: true },
	});

	if (memberRecord?.role === "owner" || memberRecord?.role === "admin") {
		return new Set(allOrgServers.map((s) => s.serverId));
	}

	const licensed = await hasValidLicense(activeOrganizationId);

	if (!licensed) {
		return new Set(allOrgServers.map((s) => s.serverId));
	}

	return new Set(memberRecord?.accessedServers ?? []);
};

export const assertServerAccess = async (
	session: { userId: string; activeOrganizationId: string },
	serverId?: string | null,
) => {
	if (!serverId) {
		if (IS_CLOUD) {
			throw new TRPCError({ code: "UNAUTHORIZED" });
		}
		return;
	}
	const accessible = await getAccessibleServerIds(session);
	if (!accessible.has(serverId)) {
		throw new TRPCError({ code: "UNAUTHORIZED" });
	}
};

const toOrigin = (ip?: string | null, port?: number) => {
	try {
		return new URL(`http://${ip}:${port}`).origin;
	} catch {
		return null;
	}
};

export const getMetricsEndpoint = async (
	session: { userId: string; activeOrganizationId: string },
	url: string,
) => {
	const accessible = await getAccessibleServerIds(session);
	const servers = await db.query.server.findMany({
		where: eq(server.organizationId, session.activeOrganizationId),
	});
	const allowed = servers
		.filter((s) => accessible.has(s.serverId))
		.map((s) => ({
			origin: toOrigin(s.ipAddress, s.metricsConfig?.server?.port),
			token: s.metricsConfig?.server?.token,
		}));

	if (!IS_CLOUD) {
		const settings = await getWebServerSettings();
		allowed.push({
			origin: toOrigin(
				settings?.serverIp,
				settings?.metricsConfig?.server?.port,
			),
			token: settings?.metricsConfig?.server?.token ?? "",
		});
	}
	if (process.env.NODE_ENV !== "production") {
		allowed.push({ origin: "http://localhost:3001", token: "" });
	}

	const origin = URL.canParse(url) ? new URL(url).origin : null;
	const endpoint =
		origin && allowed.find((candidate) => candidate.origin === origin);
	if (!origin || !endpoint) {
		throw new TRPCError({
			code: "UNAUTHORIZED",
			message: "This URL is not a monitoring endpoint of your servers",
		});
	}
	return { origin, token: endpoint.token };
};

export const getMetricsOrigin = async (
	session: Parameters<typeof getMetricsEndpoint>[0],
	url: string,
) => (await getMetricsEndpoint(session, url)).origin;
