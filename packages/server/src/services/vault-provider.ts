import { db } from "@dokploy/server/db";
import {
	type apiCreateVaultProvider,
	environments,
	projects,
	type VaultProviderAssignment,
	type VaultProviderConfig,
	vaultProvider,
} from "@dokploy/server/db/schema";
import { getVaultClient } from "@dokploy/server/utils/vault";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray } from "drizzle-orm";
import type { z } from "zod";

export type VaultProvider = typeof vaultProvider.$inferSelect;

export const VAULT_SECRET_MASK = "********";

const SENSITIVE_FIELDS: Record<VaultProviderConfig["providerType"], string[]> =
	{
		hashicorp: ["token"],
		infisical: ["clientSecret"],
		aws: ["secretAccessKey"],
		"aws-parameter-store": ["secretAccessKey"],
		doppler: ["serviceToken"],
		azure: ["clientSecret"],
		scaleway: ["secretKey"],
		phase: ["token"],
	};

export const maskVaultProviderConfig = (
	config: VaultProviderConfig,
): VaultProviderConfig => {
	const masked: Record<string, unknown> = { ...config };
	for (const field of SENSITIVE_FIELDS[config.providerType]) {
		if (masked[field]) {
			masked[field] = VAULT_SECRET_MASK;
		}
	}
	return masked as VaultProviderConfig;
};

export const mergeVaultProviderConfig = (
	incoming: VaultProviderConfig,
	existing: VaultProviderConfig,
): VaultProviderConfig => {
	const merged: Record<string, unknown> = { ...incoming };
	const previous = existing as Record<string, unknown>;
	const sensitive = SENSITIVE_FIELDS[incoming.providerType];
	let restored = false;
	for (const field of sensitive) {
		if (merged[field] === VAULT_SECRET_MASK) {
			if (incoming.providerType !== existing.providerType) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						"Credentials must be re-entered when changing the provider type",
				});
			}
			merged[field] = previous[field];
			restored = true;
		}
	}
	if (restored) {
		const keys = new Set([...Object.keys(merged), ...Object.keys(previous)]);
		for (const key of keys) {
			if (sensitive.includes(key)) continue;
			if (
				JSON.stringify(merged[key] ?? null) !==
				JSON.stringify(previous[key] ?? null)
			) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						"Credentials must be re-entered when changing the connection settings",
				});
			}
		}
	}
	return merged as VaultProviderConfig;
};

const isUniqueNameViolation = (error: unknown) =>
	error instanceof Error &&
	error.message.includes("vault_provider_org_name_idx");

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

type AssignmentScope = {
	projectId: string;
	environments: { environmentId: string }[];
}[];

export const sanitizeVaultAssignments = (
	assignments: VaultProviderAssignment[],
	scope: AssignmentScope,
) => {
	const projectsById = new Map(scope.map((p) => [p.projectId, p]));
	return assignments.flatMap((assignment) => {
		const project = projectsById.get(assignment.projectId);
		if (!project) return [];
		const liveIds = new Set(project.environments.map((e) => e.environmentId));
		const environmentIds = assignment.environmentIds.filter((id) =>
			liveIds.has(id),
		);
		const lostAllScopedEnvironments =
			assignment.environmentIds.length > 0 && environmentIds.length === 0;
		return lostAllScopedEnvironments ? [] : [{ ...assignment, environmentIds }];
	});
};

const findAssignmentScope = (
	executor: Transaction | typeof db,
	organizationId: string,
) =>
	executor.query.projects.findMany({
		where: eq(projects.organizationId, organizationId),
		columns: { projectId: true },
		with: { environments: { columns: { environmentId: true } } },
	});

export const pruneVaultAssignments = async (
	tx: Transaction,
	organizationId: string,
) => {
	const [providers, scope] = await Promise.all([
		tx.query.vaultProvider.findMany({
			where: eq(vaultProvider.organizationId, organizationId),
			columns: { vaultProviderId: true, assignments: true },
		}),
		findAssignmentScope(tx, organizationId),
	]);
	for (const provider of providers) {
		const assignments = sanitizeVaultAssignments(provider.assignments, scope);
		if (JSON.stringify(assignments) === JSON.stringify(provider.assignments))
			continue;
		await tx
			.update(vaultProvider)
			.set({ assignments })
			.where(eq(vaultProvider.vaultProviderId, provider.vaultProviderId));
	}
};

const lockAssignmentScope = async (
	tx: Transaction,
	assignments: VaultProviderAssignment[],
	organizationId: string,
): Promise<AssignmentScope> => {
	const projectIds = [...new Set(assignments.map((a) => a.projectId))];
	if (projectIds.length === 0) return [];
	const lockedProjects = await tx
		.select({ projectId: projects.projectId })
		.from(projects)
		.where(
			and(
				eq(projects.organizationId, organizationId),
				inArray(projects.projectId, projectIds),
			),
		)
		.for("key share");
	if (lockedProjects.length === 0) return [];
	const lockedEnvironments = await tx
		.select({
			environmentId: environments.environmentId,
			projectId: environments.projectId,
		})
		.from(environments)
		.where(
			inArray(
				environments.projectId,
				lockedProjects.map((p) => p.projectId),
			),
		)
		.for("key share");
	return lockedProjects.map(({ projectId }) => ({
		projectId,
		environments: lockedEnvironments.filter((e) => e.projectId === projectId),
	}));
};

const validateAssignments = async (
	tx: Transaction,
	assignments: VaultProviderAssignment[],
	organizationId: string,
) => {
	const scope = await lockAssignmentScope(tx, assignments, organizationId);
	for (const assignment of assignments) {
		const project = scope.find((p) => p.projectId === assignment.projectId);
		if (!project) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: "Assignment references a project outside this organization",
			});
		}
		const environmentIds = new Set(
			project.environments.map((e) => e.environmentId),
		);
		for (const environmentId of assignment.environmentIds) {
			if (!environmentIds.has(environmentId)) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						"Assignment references an environment outside the selected project",
				});
			}
		}
	}
};

export const createVaultProvider = async (
	input: z.infer<typeof apiCreateVaultProvider>,
	organizationId: string,
) => {
	try {
		const newProvider = await db.transaction(async (tx) => {
			await validateAssignments(tx, input.assignments, organizationId);
			return await tx
				.insert(vaultProvider)
				.values({
					name: input.name,
					providerType: input.config.providerType,
					config: input.config,
					assignments: input.assignments,
					organizationId,
				})
				.returning()
				.then((value) => value[0]);
		});

		if (!newProvider) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: "Error creating the vault provider",
			});
		}
		return newProvider;
	} catch (error) {
		if (isUniqueNameViolation(error)) {
			throw new TRPCError({
				code: "CONFLICT",
				message: `A vault provider named "${input.name}" already exists in this organization`,
			});
		}
		throw error;
	}
};

export const findVaultProviderById = async (vaultProviderId: string) => {
	const provider = await db.query.vaultProvider.findFirst({
		where: eq(vaultProvider.vaultProviderId, vaultProviderId),
	});
	if (!provider) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Vault provider not found",
		});
	}
	return provider;
};

export const findVaultProviderInOrganization = async (
	vaultProviderId: string,
	organizationId: string,
) => {
	const provider = await findVaultProviderById(vaultProviderId);
	if (provider.organizationId !== organizationId) {
		throw new TRPCError({
			code: "UNAUTHORIZED",
			message: "You are not allowed to access this vault provider",
		});
	}
	const scope = await findAssignmentScope(db, organizationId);
	return {
		...provider,
		assignments: sanitizeVaultAssignments(provider.assignments, scope),
	};
};

export const findVaultProvidersByOrganizationId = async (
	organizationId: string,
) => {
	const [providers, scope] = await Promise.all([
		db.query.vaultProvider.findMany({
			where: eq(vaultProvider.organizationId, organizationId),
			orderBy: (providers, { asc }) => [asc(providers.name)],
		}),
		findAssignmentScope(db, organizationId),
	]);
	return providers.map((provider) => ({
		...provider,
		assignments: sanitizeVaultAssignments(provider.assignments, scope),
	}));
};

export const updateVaultProvider = async (
	vaultProviderId: string,
	name: string,
	config: VaultProviderConfig,
	assignments: VaultProviderAssignment[],
) => {
	const existing = await findVaultProviderById(vaultProviderId);
	const mergedConfig = mergeVaultProviderConfig(config, existing.config);

	try {
		const updated = await db.transaction(async (tx) => {
			await validateAssignments(tx, assignments, existing.organizationId);
			return await tx
				.update(vaultProvider)
				.set({
					name,
					providerType: mergedConfig.providerType,
					config: mergedConfig,
					assignments,
				})
				.where(eq(vaultProvider.vaultProviderId, vaultProviderId))
				.returning()
				.then((res) => res[0]);
		});

		if (!updated) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: "Error updating the vault provider",
			});
		}
		return updated;
	} catch (error) {
		if (isUniqueNameViolation(error)) {
			throw new TRPCError({
				code: "CONFLICT",
				message: `A vault provider named "${name}" already exists in this organization`,
			});
		}
		throw error;
	}
};

export const removeVaultProvider = async (vaultProviderId: string) => {
	const removed = await db
		.delete(vaultProvider)
		.where(eq(vaultProvider.vaultProviderId, vaultProviderId))
		.returning()
		.then((res) => res[0]);

	if (!removed) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Vault provider not found",
		});
	}
	return removed;
};

export const testVaultProviderConnection = async (
	config: VaultProviderConfig,
) => {
	const client = getVaultClient(config.providerType);
	try {
		await client.testConnection(config);
	} catch (error) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				error instanceof Error
					? error.message
					: "Error connecting to the vault provider",
		});
	}
};

export const listVaultProviderSecretNames = async (
	config: VaultProviderConfig,
) => {
	const client = getVaultClient(config.providerType);
	if (!client.listSecretNames) {
		return [];
	}
	try {
		return await client.listSecretNames(config);
	} catch {
		return [];
	}
};
