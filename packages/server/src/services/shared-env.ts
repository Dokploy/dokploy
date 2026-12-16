import { db } from "@dokploy/server/db";
import {
	type apiCreateSharedEnv,
	type apiUpdateSharedEnv,
	applications,
	compose,
	type SharedEnvServiceType,
	sharedEnv,
	sharedEnvLink,
} from "@dokploy/server/db/schema";
import { TRPCError } from "@trpc/server";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { z } from "zod";
import { layerEnvironmentVariables } from "../utils/env/layers";

export type SharedEnv = typeof sharedEnv.$inferSelect;

export type SharedEnvSource =
	| { type: "app" }
	| { type: "group"; sharedEnvId: string; name: string };

export interface SharedEnvUsage {
	serviceId: string;
	serviceType: SharedEnvServiceType;
	name: string;
	appName: string;
}

type ServiceRef = { applicationId: string } | { composeId: string };

const linkColumn = (serviceType: SharedEnvServiceType) =>
	serviceType === "application"
		? sharedEnvLink.applicationId
		: sharedEnvLink.composeId;

export const findSharedEnvById = async (sharedEnvId: string) => {
	const group = await db.query.sharedEnv.findFirst({
		where: eq(sharedEnv.sharedEnvId, sharedEnvId),
	});
	if (!group) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Shared env group not found",
		});
	}
	return group;
};

export const findSharedEnvsByEnvironmentId = async (environmentId: string) => {
	const groups = await db.query.sharedEnv.findMany({
		where: eq(sharedEnv.environmentId, environmentId),
		orderBy: asc(sharedEnv.name),
		with: {
			links: {
				with: {
					application: {
						columns: { applicationId: true, name: true, appName: true },
					},
					compose: { columns: { composeId: true, name: true, appName: true } },
				},
			},
		},
	});

	return groups.map(({ links, ...group }) => ({
		...group,
		usedBy: links.flatMap((link): SharedEnvUsage[] => {
			if (link.application) {
				return [
					{
						serviceId: link.application.applicationId,
						serviceType: "application",
						name: link.application.name,
						appName: link.application.appName,
					},
				];
			}
			if (link.compose) {
				return [
					{
						serviceId: link.compose.composeId,
						serviceType: "compose",
						name: link.compose.name,
						appName: link.compose.appName,
					},
				];
			}
			return [];
		}),
	}));
};

const assertNameFree = async (
	environmentId: string,
	name: string,
	exceptId?: string,
) => {
	const existing = await db.query.sharedEnv.findFirst({
		where: and(
			eq(sharedEnv.environmentId, environmentId),
			eq(sharedEnv.name, name),
			exceptId ? ne(sharedEnv.sharedEnvId, exceptId) : undefined,
		),
		columns: { sharedEnvId: true },
	});
	if (existing) {
		throw new TRPCError({
			code: "CONFLICT",
			message: `A group named "${name}" already exists`,
		});
	}
};

export const createSharedEnv = async (
	input: z.infer<typeof apiCreateSharedEnv>,
) => {
	await assertNameFree(input.environmentId, input.name);
	const [group] = await db
		.insert(sharedEnv)
		.values({ ...input, env: input.env ?? "" })
		.returning();
	if (!group) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Error creating the shared env group",
		});
	}
	return group;
};

export const updateSharedEnv = async (
	input: z.infer<typeof apiUpdateSharedEnv>,
) => {
	const { sharedEnvId, ...data } = input;
	const current = await findSharedEnvById(sharedEnvId);
	if (data.name !== undefined && data.name !== current.name) {
		await assertNameFree(current.environmentId, data.name, sharedEnvId);
	}
	const [group] = await db
		.update(sharedEnv)
		.set(data)
		.where(eq(sharedEnv.sharedEnvId, sharedEnvId))
		.returning();
	return group ?? current;
};

export const removeSharedEnv = async (sharedEnvId: string) => {
	const [group] = await db
		.delete(sharedEnv)
		.where(eq(sharedEnv.sharedEnvId, sharedEnvId))
		.returning();
	return group;
};

const findLinkableService = async (
	serviceId: string,
	serviceType: SharedEnvServiceType,
) => {
	const service =
		serviceType === "application"
			? await db.query.applications.findFirst({
					where: eq(applications.applicationId, serviceId),
					columns: { env: true, environmentId: true, appName: true },
				})
			: await db.query.compose.findFirst({
					where: eq(compose.composeId, serviceId),
					columns: { env: true, environmentId: true, appName: true },
				});
	if (!service) {
		throw new TRPCError({ code: "NOT_FOUND", message: "Service not found" });
	}
	return service;
};

const serviceEnvironmentId = (
	serviceId: string,
	serviceType: SharedEnvServiceType,
) =>
	serviceType === "application"
		? db
				.select({ environmentId: applications.environmentId })
				.from(applications)
				.where(eq(applications.applicationId, serviceId))
		: db
				.select({ environmentId: compose.environmentId })
				.from(compose)
				.where(eq(compose.composeId, serviceId));

// Skip links left by a service move.
export const findLinkedSharedEnvs = (
	serviceId: string,
	serviceType: SharedEnvServiceType,
) =>
	db
		.select({
			sharedEnvId: sharedEnv.sharedEnvId,
			name: sharedEnv.name,
			env: sharedEnv.env,
		})
		.from(sharedEnvLink)
		.innerJoin(sharedEnv, eq(sharedEnvLink.sharedEnvId, sharedEnv.sharedEnvId))
		.where(
			and(
				eq(linkColumn(serviceType), serviceId),
				inArray(
					sharedEnv.environmentId,
					serviceEnvironmentId(serviceId, serviceType),
				),
			),
		)
		.orderBy(asc(sharedEnvLink.position));

export const removeSharedEnvLinks = (
	serviceId: string,
	serviceType: SharedEnvServiceType,
) => db.delete(sharedEnvLink).where(eq(linkColumn(serviceType), serviceId));

export const setSharedEnvLinks = async ({
	serviceId,
	serviceType,
	sharedEnvIds,
}: {
	serviceId: string;
	serviceType: SharedEnvServiceType;
	sharedEnvIds: string[];
}) => {
	const service = await findLinkableService(serviceId, serviceType);
	const ids = [...new Set(sharedEnvIds)];
	const serviceColumn =
		serviceType === "application" ? "applicationId" : "composeId";

	await db.transaction(async (tx) => {
		// Lock row so concurrent saves don't merge.
		const [locked] =
			serviceType === "application"
				? await tx
						.select({ environmentId: applications.environmentId })
						.from(applications)
						.where(eq(applications.applicationId, serviceId))
						.for("update")
				: await tx
						.select({ environmentId: compose.environmentId })
						.from(compose)
						.where(eq(compose.composeId, serviceId))
						.for("update");
		if (!locked) {
			throw new TRPCError({ code: "NOT_FOUND", message: "Service not found" });
		}

		if (ids.length > 0) {
			const groups = await tx
				.select({
					sharedEnvId: sharedEnv.sharedEnvId,
					environmentId: sharedEnv.environmentId,
				})
				.from(sharedEnv)
				.where(inArray(sharedEnv.sharedEnvId, ids));
			const sameEnvironment = groups.every(
				(group) => group.environmentId === locked.environmentId,
			);
			if (groups.length !== ids.length || !sameEnvironment) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Link only groups from the service environment",
				});
			}
		}

		await tx
			.delete(sharedEnvLink)
			.where(eq(linkColumn(serviceType), serviceId));
		if (ids.length > 0) {
			await tx.insert(sharedEnvLink).values(
				ids.map((sharedEnvId, position) => ({
					sharedEnvId,
					position,
					[serviceColumn]: serviceId,
				})),
			);
		}
	});

	return service;
};

// Callers preset sharedEnvs to skip groups (previews).
export const withSharedEnvs = async <
	T extends ServiceRef & { sharedEnvs?: string[] },
>(
	entity: T,
): Promise<T & { sharedEnvs: string[] }> => {
	if (entity.sharedEnvs) {
		return { ...entity, sharedEnvs: entity.sharedEnvs };
	}
	const linked =
		"applicationId" in entity
			? await findLinkedSharedEnvs(entity.applicationId, "application")
			: await findLinkedSharedEnvs(entity.composeId, "compose");
	return { ...entity, sharedEnvs: linked.map((group) => group.env) };
};

export const getServiceEnvLayers = async (
	serviceId: string,
	serviceType: SharedEnvServiceType,
	{ includeGroupValues }: { includeGroupValues: boolean },
) => {
	const service = await findLinkableService(serviceId, serviceType);
	const [linked, groups] = await Promise.all([
		findLinkedSharedEnvs(serviceId, serviceType),
		db.query.sharedEnv.findMany({
			where: eq(sharedEnv.environmentId, service.environmentId),
			columns: { sharedEnvId: true, name: true },
			orderBy: asc(sharedEnv.name),
		}),
	]);

	const rows = layerEnvironmentVariables<SharedEnvSource>([
		...linked.map((group) => ({
			source: {
				type: "group" as const,
				sharedEnvId: group.sharedEnvId,
				name: group.name,
			},
			env: group.env,
		})),
		{ source: { type: "app" as const }, env: service.env },
	]);

	const visible = (value: string, source: SharedEnvSource) =>
		source.type === "app" || includeGroupValues ? value : null;

	return {
		environmentId: service.environmentId,
		linked: linked.map(({ sharedEnvId, name }) => ({ sharedEnvId, name })),
		available: groups,
		canReadGroups: includeGroupValues,
		rows: rows.map((row) => ({
			key: row.key,
			value: visible(row.value, row.source),
			source: row.source,
			overridden: row.overridden.map((entry) => ({
				value: visible(entry.value, entry.source),
				source: entry.source,
			})),
		})),
	};
};
