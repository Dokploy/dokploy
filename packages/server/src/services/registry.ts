import { db } from "@dokploy/server/db";
import { type apiCreateRegistry, registry } from "@dokploy/server/db/schema";
import { ExecError } from "@dokploy/server/utils/process/ExecError";
import {
	execAsync,
	execAsyncRemote,
	execFileAsync,
} from "@dokploy/server/utils/process/execAsync";
import { TRPCError } from "@trpc/server";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { z } from "zod";
import { IS_CLOUD } from "../constants";

export type Registry = typeof registry.$inferSelect;

function shEscape(s: string | undefined): string {
	if (!s) return "''";
	return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function safeDockerLoginCommand(
	registry: string | undefined,
	user: string | undefined,
	pass: string | undefined,
) {
	const escapedRegistry = shEscape(registry);
	const escapedUser = shEscape(user);
	const escapedPassword = shEscape(pass);
	return `printf %s ${escapedPassword} | docker login ${escapedRegistry} -u ${escapedUser} --password-stdin`;
}

export async function dockerLogin(
	registryUrl: string | undefined,
	username: string | undefined,
	password: string | undefined,
	serverId?: string | null,
	timeoutMs?: number,
): Promise<void> {
	const args = [
		"login",
		registryUrl ?? "",
		"--username",
		username ?? "",
		"--password-stdin",
	];
	try {
		if (serverId && serverId !== "none") {
			const command = `docker login ${shEscape(registryUrl)} --username ${shEscape(username)} --password-stdin`;
			await execAsyncRemote(serverId, command, undefined, password ?? "");
		} else {
			await execFileAsync("docker", args, {
				input: password ?? "",
				...(timeoutMs !== undefined && { timeoutMs }),
			});
		}
	} catch (error) {
		// Do not retain an execution error that may contain echoed credentials.
		throw new Error(sanitizeRegistryError(error, password));
	}
}

export const loginOrganizationRegistries = async (
	organizationId: string,
	serverId: string | null,
	logPath: string,
) => {
	const registries = await db.query.registry.findMany({
		where: and(
			eq(registry.organizationId, organizationId),
			serverId ? eq(registry.serverId, serverId) : isNull(registry.serverId),
		),
		orderBy: [asc(registry.createdAt), asc(registry.registryId)],
	});
	for (const registry of registries) {
		try {
			await dockerLogin(
				registry.registryUrl,
				registry.username,
				registry.password,
				serverId,
			);
		} catch (error) {
			const warning = `echo ${shEscape(`⚠️ Could not log in to registry ${registry.registryName}: ${(error as Error).message}`)} >> ${shEscape(logPath)}`;
			await (serverId
				? execAsyncRemote(serverId, warning)
				: execAsync(warning)
			).catch(() => {});
		}
	}
};

function sanitizeRegistryError(
	error: unknown,
	password: string | null | undefined,
): string {
	const base =
		error instanceof Error ? error.message : "Error with registry login";
	const stderr = error instanceof ExecError ? error.stderr?.trim() : "";
	const message = stderr ? `${base}. Stderr: ${stderr}` : base;
	if (!password) return message;
	return message.split(password).join("***");
}

export const createRegistry = async (
	input: z.infer<typeof apiCreateRegistry>,
	organizationId: string,
) => {
	return await db.transaction(async (tx) => {
		const newRegistry = await tx
			.insert(registry)
			.values({
				...input,
				organizationId: organizationId,
			})
			.returning()
			.then((value) => value[0]);

		if (!newRegistry) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: "Error input:  Inserting registry",
			});
		}

		if (IS_CLOUD && !input.serverId) {
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "Select a server to add the registry",
			});
		}
		try {
			if (input.serverId || newRegistry.registryType === "cloud") {
				await dockerLogin(
					input.registryUrl,
					input.username,
					input.password,
					input.serverId,
				);
			}
		} catch (error) {
			const sanitized = sanitizeRegistryError(error, input.password);
			throw new TRPCError({ code: "BAD_REQUEST", message: sanitized });
		}

		return newRegistry;
	});
};

export const assertNoAssignedRegistries = async (serverId: string) => {
	const assigned = await db.query.registry.findFirst({
		where: eq(registry.serverId, serverId),
		columns: { registryId: true },
	});
	if (assigned) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				"Reassign or remove the registries assigned to this server before deleting it.",
		});
	}
};

export const removeRegistry = async (registryId: string) => {
	const [removed] = await db
		.delete(registry)
		.where(eq(registry.registryId, registryId))
		.returning()
		.catch((cause) => {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: "Error removing this registry",
				cause,
			});
		});

	if (!removed) {
		throw new TRPCError({ code: "NOT_FOUND", message: "Registry not found" });
	}

	let logoutWarning: string | null = null;
	if (!IS_CLOUD) {
		const command = `docker logout ${shEscape(removed.registryUrl)}`;
		try {
			if (removed.serverId) await execAsyncRemote(removed.serverId, command);
			else await execAsync(command);
		} catch {
			logoutWarning =
				"Registry removed, but Docker logout failed. Credentials may still be cached on the server.";
		}
	}
	return { ...removed, logoutWarning };
};

export const updateRegistry = async (
	registryId: string,
	registryData: Partial<Registry>,
) => {
	try {
		return await db.transaction(async (tx) => {
			const [updated] = await tx
				.update(registry)
				.set(registryData)
				.where(eq(registry.registryId, registryId))
				.returning();
			if (!updated) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Registry not found",
				});
			}
			if (IS_CLOUD && !updated.serverId) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Select a server to add the registry",
				});
			}
			if (updated.serverId || updated.registryType === "cloud") {
				await dockerLogin(
					updated.registryUrl,
					updated.username,
					updated.password,
					updated.serverId,
				);
			}
			return updated;
		});
	} catch (error) {
		const message =
			error instanceof TRPCError
				? error.message
				: error instanceof Error
					? error.message
					: "Error updating this registry";
		throw new TRPCError({
			code: "BAD_REQUEST",
			message,
		});
	}
};

export const findRegistryById = async (registryId: string) => {
	const registryResponse = await db.query.registry.findFirst({
		where: eq(registry.registryId, registryId),
		columns: {
			password: false,
		},
	});
	if (!registryResponse) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Registry not found",
		});
	}
	return registryResponse;
};

export const findRegistryByIdWithCredentials = async (registryId: string) => {
	const registryResponse = await db.query.registry.findFirst({
		where: eq(registry.registryId, registryId),
	});
	if (!registryResponse) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Registry not found",
		});
	}
	return registryResponse;
};

export const findAllRegistryByOrganizationId = async (
	organizationId: string,
) => {
	const registryResponse = await db.query.registry.findMany({
		where: eq(registry.organizationId, organizationId),
	});
	return registryResponse;
};

/**
 * Re-runs `docker login` on the Dokploy host for its locally assigned cloud registries.
 * Docker's credential store (~/.docker/config.json) lives outside the database
 * and the Dokploy data directory, so it is not recovered by a restore.
 */
export const reloginAllRegistries = async (
	emit?: (log: string) => void,
): Promise<{ succeeded: number; failed: number }> => {
	let succeeded = 0;
	let failed = 0;
	if (IS_CLOUD) {
		return { succeeded, failed };
	}
	const registries = await db.query.registry.findMany({
		where: and(eq(registry.registryType, "cloud"), isNull(registry.serverId)),
		orderBy: [asc(registry.createdAt), asc(registry.registryId)],
	});
	const activeRegistryNames = new Map<string, string>();
	for (const item of registries) {
		try {
			await dockerLogin(
				item.registryUrl,
				item.username,
				item.password,
				null,
				30_000,
			);
			succeeded++;
			const host = item.registryUrl || "docker.io";
			const previous = activeRegistryNames.get(host);
			if (previous !== undefined) {
				emit?.(
					`Warning: registries "${previous}" and "${item.registryName}" share ${host}. Docker is now using "${item.registryName}" for that host.`,
				);
			}
			activeRegistryNames.set(host, item.registryName);
			emit?.(`Logged in to registry ${item.registryName}`);
		} catch (error) {
			failed++;
			emit?.(
				`Warning: could not log in to registry ${item.registryName}: ${
					error instanceof Error ? error.message : "unknown error"
				}`,
			);
		}
	}
	return { succeeded, failed };
};
