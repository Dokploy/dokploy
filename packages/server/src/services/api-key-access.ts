import { AsyncLocalStorage } from "node:async_hooks";
import { db } from "@dokploy/server/db";
import {
	apikey,
	gitProvider,
	type member,
	organizationRole,
	projects,
	server,
	type user,
} from "@dokploy/server/db/schema";
import { API_KEY_READ_ONLY_ROLE } from "@dokploy/server/lib/access-control";
import {
	type ApiKeyAccess,
	type ApiKeyResources,
	apiKeyCapabilitiesSchema,
} from "@dokploy/server/lib/api-key-access";
import { hasValidLicense } from "@dokploy/server/services/proprietary/license-key";
import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";

type Member = typeof member.$inferSelect;
type MemberWithUser = Member & { user: typeof user.$inferSelect };

export type RestrictedApiKey = {
	id: string;
	access: ApiKeyAccess;
	/** The owner's membership narrowed down to what the key allows. */
	member: MemberWithUser;
};

const isPrivileged = ({ role }: Pick<Member, "role">) =>
	role === "owner" || role === "admin";

const findOrganizationResources = async (organizationId: string) => {
	const [projectTree, servers, gitProviders] = await Promise.all([
		db.query.projects.findMany({
			where: eq(projects.organizationId, organizationId),
			columns: { projectId: true },
			with: {
				environments: {
					columns: { environmentId: true },
					with: {
						applications: { columns: { applicationId: true } },
						compose: { columns: { composeId: true } },
						postgres: { columns: { postgresId: true } },
						mysql: { columns: { mysqlId: true } },
						mariadb: { columns: { mariadbId: true } },
						mongo: { columns: { mongoId: true } },
						redis: { columns: { redisId: true } },
						libsql: { columns: { libsqlId: true } },
						kubernetes: { columns: { kubernetesId: true } },
					},
				},
			},
		}),
		db.query.server.findMany({
			where: eq(server.organizationId, organizationId),
			columns: { serverId: true },
		}),
		db.query.gitProvider.findMany({
			where: eq(gitProvider.organizationId, organizationId),
			columns: { gitProviderId: true },
		}),
	]);
	const environments = projectTree.flatMap((project) => project.environments);

	return {
		accessedProjects: projectTree.map((project) => project.projectId),
		accessedEnvironments: environments.map((env) => env.environmentId),
		accessedServices: environments.flatMap(
			({ environmentId: _, ...services }) =>
				Object.values(services)
					.flat()
					.flatMap((service): string[] => Object.values(service)),
		),
		accessedServers: servers.map((s) => s.serverId),
		accessedGitProviders: gitProviders.map((p) => p.gitProviderId),
	};
};

// Owners and admins have no access lists of their own: they reach everything.
const findAccessibleResources = async (owner: Member) =>
	isPrivileged(owner) ? findOrganizationResources(owner.organizationId) : owner;

const canUseRole = async (owner: Member, role: string) => {
	if (!isPrivileged(owner)) return false;
	if (!(await hasValidLicense(owner.organizationId))) return false;
	const customRole = await db.query.organizationRole.findFirst({
		where: and(
			eq(organizationRole.organizationId, owner.organizationId),
			eq(organizationRole.role, role),
		),
		columns: { id: true },
	});
	return !!customRole;
};

const memberRoleFor = (access: ApiKeyAccess) => {
	switch (access.type) {
		case "readOnly":
			return API_KEY_READ_ONLY_ROLE;
		case "custom":
			return "member";
		case "role":
			return access.role;
	}
};

const intersect = (accessible: string[], selected: string[] | undefined) =>
	selected ? accessible.filter((id) => selected.includes(id)) : [...accessible];

/** Returns null when the key's custom role can no longer be used. */
export const restrictApiKey = async (
	id: string,
	access: ApiKeyAccess,
	owner: MemberWithUser,
): Promise<RestrictedApiKey | null> => {
	if (access.type === "role" && !(await canUseRole(owner, access.role))) {
		return null;
	}
	const accessible = await findAccessibleResources(owner);
	const { resources } = access;

	return {
		id,
		access,
		member: {
			...owner,
			...apiKeyCapabilitiesSchema.parse(
				access.type === "custom" ? access.capabilities : {},
			),
			canAccessToAPI: false,
			role: memberRoleFor(access),
			accessedServers: accessible.accessedServers,
			accessedGitProviders: accessible.accessedGitProviders,
			accessedProjects: intersect(
				accessible.accessedProjects,
				resources?.accessedProjects,
			),
			accessedEnvironments: intersect(
				accessible.accessedEnvironments,
				resources?.accessedEnvironments,
			),
			accessedServices: intersect(
				accessible.accessedServices,
				resources?.accessedServices,
			),
		},
	};
};

export const assertCanGrantApiKeyAccess = async (
	owner: Member,
	access: ApiKeyAccess,
) => {
	if (access.type === "role" && !(await canUseRole(owner, access.role))) {
		throw new TRPCError({
			code: "FORBIDDEN",
			message:
				"Custom roles on API keys require an enterprise license and an owner or admin",
		});
	}
	const { resources } = access;
	if (!resources) return;

	const accessible = await findAccessibleResources(owner);
	const isAccessible = (
		Object.keys(resources) as (keyof ApiKeyResources)[]
	).every((key) => resources[key].every((id) => accessible[key].includes(id)));
	if (!isAccessible) {
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "You don't have access to some of the selected resources",
		});
	}
};

// Permission helpers receive a user and organization id, not the request, so the
// key travels alongside: a caller that forgets about it can't widen its access.
const currentApiKey = new AsyncLocalStorage<RestrictedApiKey>();

export const runWithApiKey = <T>(key: RestrictedApiKey, callback: () => T) =>
	currentApiKey.run(key, callback);

export const getApiKeyMember = (userId: string, organizationId: string) => {
	const apiKeyMember = currentApiKey.getStore()?.member;
	return apiKeyMember?.userId === userId &&
		apiKeyMember.organizationId === organizationId
		? apiKeyMember
		: undefined;
};

/** Lets a key keep working with the resources it creates. */
export const grantToCurrentApiKey = async (
	resource: keyof ApiKeyResources,
	resourceId: string,
) => {
	const key = currentApiKey.getStore();
	if (!key) return;
	key.member[resource].push(resourceId);
	if (!key.access.resources) return;

	const path = sql`ARRAY['resources', ${resource}]::text[]`;
	await db
		.update(apikey)
		.set({
			access: sql`jsonb_set(${apikey.access}, ${path}, (${apikey.access} #> ${path}) || to_jsonb(${resourceId}::text))`,
		})
		.where(eq(apikey.id, key.id));
};

const usesRole = (organizationId: string, role: string) =>
	and(
		sql`${apikey.metadata}::jsonb ->> 'organizationId' = ${organizationId}`,
		sql`${apikey.access} ->> 'type' = 'role'`,
		sql`${apikey.access} ->> 'role' = ${role}`,
	);

export const countApiKeysWithRole = (organizationId: string, role: string) =>
	db.$count(apikey, usesRole(organizationId, role));

export const renameApiKeysRole = (
	organizationId: string,
	role: string,
	newRole: string,
) =>
	db
		.update(apikey)
		.set({
			access: sql`jsonb_set(${apikey.access}, '{role}', to_jsonb(${newRole}::text))`,
		})
		.where(usesRole(organizationId, role));
