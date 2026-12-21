import { IS_CLOUD } from "@dokploy/server/constants";
import { db } from "@dokploy/server/db";
import { member, organization } from "@dokploy/server/db/schema";
import { findServersByOrganizationForVectorAgent } from "@dokploy/server/services/server";
import {
	getWebServerSettings,
	releaseWebServerAgent,
} from "@dokploy/server/services/web-server-settings";
import {
	removeVectorAgent,
	withVectorTargetLock,
} from "@dokploy/server/setup/vector-setup";
import { DEFAULT_ORGANIZATION_MEMBERSHIP_LIMIT } from "@dokploy/server/utils/organization-membership-limit";
import { and, count, eq } from "drizzle-orm";

export const getOrganizationMembershipLimit = async (
	organizationId: string,
) => {
	const row = await db.query.organization.findFirst({
		where: eq(organization.id, organizationId),
		columns: { membershipLimit: true },
	});
	return row?.membershipLimit ?? DEFAULT_ORGANIZATION_MEMBERSHIP_LIMIT;
};

export const ORGANIZATION_MEMBERSHIP_LIMIT_REACHED_MESSAGE =
	"This organization has reached its member limit";

// For joins that skip Better Auth's organization plugin (credentials, SSO, SCIM).
// Inside a transaction the row lock makes concurrent joins wait, so they can't
// both take the last seat. The count includes the owner.
export const hasRoomForNewMember = async (
	organizationId: string,
	executor: Pick<typeof db, "select"> = db,
) => {
	const [row] = await executor
		.select({ membershipLimit: organization.membershipLimit })
		.from(organization)
		.where(eq(organization.id, organizationId))
		.for("update");
	const [members] = await executor
		.select({ total: count() })
		.from(member)
		.where(eq(member.organizationId, organizationId));
	const limit = row?.membershipLimit ?? DEFAULT_ORGANIZATION_MEMBERSHIP_LIMIT;
	return (members?.total ?? 0) < limit;
};

// Adds the user unless they are already a member, holding the organization row
// lock from the count to the insert. An existing member is never refused, so
// lowering the limit doesn't lock anyone out.
export const joinOrganizationWithinLimit = async ({
	userId,
	organizationId,
	role,
	isDefault,
}: {
	userId: string;
	organizationId: string;
	role: string;
	isDefault: boolean;
}): Promise<"joined" | "already-member" | "full"> =>
	db.transaction(async (tx) => {
		const hasRoom = await hasRoomForNewMember(organizationId, tx);
		const existing = await tx.query.member.findFirst({
			where: and(
				eq(member.userId, userId),
				eq(member.organizationId, organizationId),
			),
			columns: { id: true },
		});
		if (existing) return "already-member";
		if (!hasRoom) return "full";
		await tx.insert(member).values({
			userId,
			organizationId,
			role,
			isDefault,
			createdAt: new Date(),
		});
		return "joined";
	});

export const removeVectorAgents = async (organizationId: string) => {
	// Even with an empty selection: Remove saves it before stopping the agent, so a failed Remove can leave one running.
	const servers = await findServersByOrganizationForVectorAgent(organizationId);
	await Promise.all(
		servers.map((server) =>
			withVectorTargetLock(server.serverId, () =>
				removeVectorAgent(server.serverId),
			).catch((error) => {
				console.error(
					`[Vector] Failed to remove the agent on server ${server.serverId} before deleting organization ${organizationId}:`,
					error,
				);
			}),
		),
	);

	if (IS_CLOUD) return;
	await withVectorTargetLock(undefined, async () => {
		const settings = await getWebServerSettings();
		if (settings?.vectorAgentOrganizationId !== organizationId) return;
		await removeVectorAgent().catch((error) => {
			console.error(
				`[Vector] Failed to remove the local agent before deleting organization ${organizationId}:`,
				error,
			);
		});
		await releaseWebServerAgent(organizationId);
	});
};

export const deleteOrganization = async (organizationId: string) => {
	await removeVectorAgents(organizationId);
	return await db
		.delete(organization)
		.where(eq(organization.id, organizationId));
};
