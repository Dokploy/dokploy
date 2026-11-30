import { db } from "@dokploy/server/db";
import {
	type apiCreateMiddleware,
	type apiUpdateMiddleware,
	middlewares,
} from "@dokploy/server/db/schema";
import {
	loadOrCreateConfig,
	loadOrCreateConfigRemote,
	withTraefikConfigLock,
	writeAppTraefikConfig,
} from "@dokploy/server/utils/traefik/application";
import { applyCustomMiddlewares } from "@dokploy/server/utils/traefik/custom-middleware";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { findApplicationById } from "./application";

export type Middleware = typeof middlewares.$inferSelect;

export const findMiddlewareById = async (middlewareId: string) => {
	const middleware = await db.query.middlewares.findFirst({
		where: eq(middlewares.middlewareId, middlewareId),
	});
	if (!middleware) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Middleware not found",
		});
	}
	return middleware;
};

const syncApplicationMiddlewares = async (applicationId: string) => {
	const application = await findApplicationById(applicationId);
	const { appName, serverId } = application;

	await withTraefikConfigLock(appName, serverId, async () => {
		const config = serverId
			? await loadOrCreateConfigRemote(serverId, appName)
			: loadOrCreateConfig(appName);
		applyCustomMiddlewares(config, appName, application.middlewares);
		await writeAppTraefikConfig(config, appName, serverId);
	});
};

export const createMiddleware = async (
	input: z.infer<typeof apiCreateMiddleware>,
) => {
	const middleware = await db
		.insert(middlewares)
		.values(input)
		.returning()
		.then((res) => res[0]);

	if (!middleware) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Error creating the middleware",
		});
	}

	await syncApplicationMiddlewares(middleware.applicationId);
	return middleware;
};

export const updateMiddlewareById = async (
	input: z.infer<typeof apiUpdateMiddleware>,
) => {
	const { middlewareId, ...data } = input;
	const middleware = await db
		.update(middlewares)
		.set(data)
		.where(eq(middlewares.middlewareId, middlewareId))
		.returning()
		.then((res) => res[0]);

	if (!middleware) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Middleware not found",
		});
	}

	await syncApplicationMiddlewares(middleware.applicationId);
	return middleware;
};

export const removeMiddlewareById = async (middlewareId: string) => {
	const middleware = await db
		.delete(middlewares)
		.where(eq(middlewares.middlewareId, middlewareId))
		.returning()
		.then((res) => res[0]);

	if (!middleware) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Middleware not found",
		});
	}

	await syncApplicationMiddlewares(middleware.applicationId);
	return middleware;
};
