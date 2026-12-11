import { hasPlanAccess } from "@/server/utils/billing";

type WssUser = { ownerId: string } | null | undefined;
type WssSession = { activeOrganizationId?: string | null } | null | undefined;

export const hasPlanOverWss = async (user: WssUser, session: WssSession) => {
	if (!user?.ownerId || !session?.activeOrganizationId) return true;
	return hasPlanAccess(user.ownerId, session.activeOrganizationId);
};

export const isSignInBlockedOverWss = (
	session: { signInBlock?: string | null } | null | undefined,
) => !!session?.signInBlock;
