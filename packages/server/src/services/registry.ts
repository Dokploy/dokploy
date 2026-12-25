import { db } from "@dokploy/server/db";
import { type apiCreateRegistry, registry } from "@dokploy/server/db/schema";
import { ExecError } from "@dokploy/server/utils/process/ExecError";
import {
	execAsync,
	execAsyncRemote,
	execFileAsync,
} from "@dokploy/server/utils/process/execAsync";
import { TRPCError } from "@trpc/server";
import { asc, eq } from "drizzle-orm";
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

const registryHost = (url: string) => {
	const host = url.toLowerCase();
	return !host || host === "index.docker.io" || host === "registry-1.docker.io"
		? "docker.io"
		: host;
};

function imageRepository(image: string) {
	const repository = image
		.trim()
		.replace(/@.*$/, "")
		.replace(/:[^/]+$/, "");
	const slash = repository.indexOf("/");
	const first = repository.slice(0, slash);
	if (slash !== -1 && (first === "localhost" || /[.:]/.test(first))) {
		return { host: registryHost(first), path: repository.slice(slash + 1) };
	}
	return {
		host: "docker.io",
		path: slash === -1 ? `library/${repository}` : repository,
	};
}

function matchRegistry(candidates: Registry[], host: string, path: string) {
	let best: Registry | null | undefined;
	let length = 0;
	for (const candidate of candidates) {
		// Like getRegistryTag, accept a namespace or fall back to the username.
		const prefix = (candidate.imagePrefix?.trim() || candidate.username)
			.toLowerCase()
			.replace(/^\/+|\/+$/g, "");
		const slash = prefix.indexOf("/");
		const relative =
			slash !== -1 && registryHost(prefix.slice(0, slash)) === host
				? prefix.slice(slash + 1)
				: prefix;
		if (!relative || (path !== relative && !path.startsWith(`${relative}/`)))
			continue;
		if (relative.length > length) {
			best = candidate;
			length = relative.length;
		} else if (relative.length === length) {
			best = best?.username === candidate.username ? candidate : null;
		}
	}
	return best;
}

export const loginOrganizationRegistries = async (
	organizationId: string,
	serverId: string | null,
	logPath: string,
	imagesCommand?: string,
) => {
	const registries = await findAllRegistryByOrganizationId(organizationId);
	registries.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	const byHost = new Map<string, Registry[]>();
	for (const registry of registries) {
		const host = registryHost(registry.registryUrl);
		const group = byHost.get(host) ?? [];
		group.push(registry);
		byHost.set(host, group);
	}

	const run = (command: string) =>
		serverId ? execAsyncRemote(serverId, command) : execAsync(command);
	const warn = (message: string) =>
		run(`echo ${shEscape(`⚠️ ${message}`)} >> ${shEscape(logPath)}`).catch(
			() => {},
		);

	// Preserve unique logins, including private base images used only in Dockerfiles.
	const shared = [...byHost.values()].some((group) => group.length > 1);
	const images =
		shared && imagesCommand
			? await run(imagesCommand)
					.then(({ stdout }) =>
						stdout.split(/\r?\n/).filter(Boolean).map(imageRepository),
					)
					.catch(() => undefined)
			: undefined;
	for (const [host, group] of byHost) {
		let registry: Registry | null | undefined = group[0];
		if (group.length > 1) {
			// Docker stores only one login per host. Never guess based on creation order.
			const paths = images?.filter((image) => image.host === host);
			if (paths?.length === 0) continue;
			const matches = new Set(
				paths
					?.map(({ path }) => matchRegistry(group, host, path))
					.filter((match) => match !== undefined),
			);
			registry = matches.size === 1 ? matches.values().next().value : undefined;
		}
		if (!registry) {
			await warn(
				`Multiple registries share ${host}. Could not select a single login for the Compose images. Keeping the existing login.`,
			);
			continue;
		}
		try {
			await dockerLogin(
				registry.registryUrl,
				registry.username,
				registry.password,
				serverId,
			);
		} catch (error) {
			await warn(
				`Could not log in to registry ${registry.registryName}: ${(error as Error).message}`,
			);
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

		if (IS_CLOUD && !input.serverId && input.serverId !== "none") {
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "Select a server to add the registry",
			});
		}
		try {
			if (
				(input.serverId && input.serverId !== "none") ||
				newRegistry.registryType === "cloud"
			) {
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

export const removeRegistry = async (registryId: string) => {
	try {
		const response = await db
			.delete(registry)
			.where(eq(registry.registryId, registryId))
			.returning()
			.then((res) => res[0]);

		if (!response) {
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "Registry not found",
			});
		}

		if (!IS_CLOUD) {
			await execAsync(`docker logout ${shEscape(response.registryUrl)}`);
		}

		return response;
	} catch (error) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Error removing this registry",
			cause: error,
		});
	}
};

export const updateRegistry = async (
	registryId: string,
	registryData: Partial<Registry> & { serverId?: string | null },
) => {
	try {
		const response = await db
			.update(registry)
			.set({
				...registryData,
			})
			.where(eq(registry.registryId, registryId))
			.returning()
			.then((res) => res[0]);

		if (
			IS_CLOUD &&
			!registryData?.serverId &&
			registryData?.serverId !== "none"
		) {
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "Select a server to add the registry",
			});
		}

		try {
			if (
				(registryData.serverId && registryData.serverId !== "none") ||
				response?.registryType === "cloud"
			) {
				await dockerLogin(
					response?.registryUrl,
					response?.username,
					response?.password,
					registryData.serverId,
				);
			}
		} catch (execError) {
			throw new Error(sanitizeRegistryError(execError, response?.password));
		}

		return response;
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
 * Re-runs `docker login` on the Dokploy host for every stored cloud registry.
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
		where: eq(registry.registryType, "cloud"),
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
