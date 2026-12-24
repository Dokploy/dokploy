import { db } from "@dokploy/server/db";
import { formerMember, member } from "@dokploy/server/db/schema";
import { and, eq } from "drizzle-orm";

export const saveFormerMember = async (
	userId: string,
	organizationId?: string,
) => {
	const memberships = await db.query.member.findMany({
		where: and(
			eq(member.userId, userId),
			organizationId ? eq(member.organizationId, organizationId) : undefined,
		),
		columns: { organizationId: true },
		with: {
			user: { columns: { firstName: true, lastName: true, email: true } },
		},
	});
	for (const { organizationId: orgId, user } of memberships) {
		const name =
			[user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;
		await db
			.insert(formerMember)
			.values({ organizationId: orgId, userId, name })
			.onConflictDoUpdate({
				target: [formerMember.organizationId, formerMember.userId],
				set: { name, removedAt: new Date() },
			});
	}
};

export const findFormerMembers = (organizationId: string) =>
	db.query.formerMember.findMany({
		where: eq(formerMember.organizationId, organizationId),
		columns: { userId: true, name: true },
	});
