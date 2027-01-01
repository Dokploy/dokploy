import { db } from "@dokploy/server/db";
import {
	invitation,
	member,
	organization,
	user,
	webServerSettings,
} from "@dokploy/server/db/schema";
import { TRPCError } from "@trpc/server";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import { IS_CLOUD } from "../constants";
import { getWebServerSettings } from "./web-server-settings";

export const findUserById = async (userId: string) => {
	const userResult = await db.query.user.findFirst({
		where: eq(user.id, userId),
		// with: {
		// 	account: true,
		// },
	});
	if (!userResult) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "User not found",
		});
	}
	return userResult;
};

export const findOrganizationById = async (organizationId: string) => {
	const organizationResult = await db.query.organization.findFirst({
		where: eq(organization.id, organizationId),
		with: {
			owner: true,
		},
	});
	return organizationResult;
};

export const isAdminPresent = async () => {
	const admin = await db.query.member.findFirst({
		where: eq(member.role, "owner"),
	});

	if (!admin) {
		return false;
	}
	return true;
};

// A damaged or partial database restore can lose the owner's member row, which
// locks the owner out and reopens the public setup page.
export const restoreOwnerMemberships = async () => {
	const orphans = await db
		.select({ organizationId: organization.id, userId: organization.ownerId })
		.from(organization)
		.leftJoin(
			member,
			and(
				eq(member.organizationId, organization.id),
				or(eq(member.role, "owner"), eq(member.userId, organization.ownerId)),
			),
		)
		.where(isNull(member.id));
	if (orphans.length === 0) return;

	await db.insert(member).values(
		orphans.map((orphan) => ({
			...orphan,
			role: "owner",
			createdAt: new Date(),
		})),
	);
	console.log(`Restored the owner of ${orphans.length} organization(s)`);
};

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type InstanceOwnerLock = {
	tx: Transaction;
	settingsId: string;
	instanceOwnerId: string | null;
	pendingOwnerId: string | null;
	pendingOwnerExpiresAt: Date | null;
};

const findFirstOwnerId = async (executor: Pick<typeof db, "select"> = db) => {
	const [firstOwner] = await executor
		.select({ userId: member.userId })
		.from(member)
		.innerJoin(user, eq(member.userId, user.id))
		.where(eq(member.role, "owner"))
		.orderBy(asc(user.createdAt2))
		.limit(1);
	return firstOwner?.userId ?? null;
};

export const getInstanceOwnerId = async () => {
	const settings = await getWebServerSettings();
	return settings?.instanceOwnerId ?? findFirstOwnerId();
};

// Transfers lock exclusively and writes that depend on the owner lock shared.
export const withInstanceOwnerLock = async <T>(
	strength: "update" | "share",
	fn: (lock: InstanceOwnerLock) => Promise<T>,
) => {
	const settings = await getWebServerSettings();
	if (!settings) {
		throw new TRPCError({
			code: "INTERNAL_SERVER_ERROR",
			message: "Web server settings not found",
		});
	}

	return db.transaction(async (tx) => {
		const [locked] = await tx
			.select({
				instanceOwnerId: webServerSettings.instanceOwnerId,
				pendingOwnerId: webServerSettings.pendingOwnerId,
				pendingOwnerExpiresAt: webServerSettings.pendingOwnerExpiresAt,
			})
			.from(webServerSettings)
			.where(eq(webServerSettings.id, settings.id))
			.for(strength);

		return fn({
			tx,
			settingsId: settings.id,
			instanceOwnerId: locked?.instanceOwnerId ?? (await findFirstOwnerId(tx)),
			pendingOwnerId: locked?.pendingOwnerId ?? null,
			pendingOwnerExpiresAt: locked?.pendingOwnerExpiresAt ?? null,
		});
	});
};

export const isInstanceOwner = async (userId: string) => {
	return (await getInstanceOwnerId()) === userId;
};

export const findOwner = async () => {
	const instanceOwnerId = await getInstanceOwnerId();
	const admin = await db.query.member.findFirst({
		where: instanceOwnerId
			? eq(member.userId, instanceOwnerId)
			: eq(member.role, "owner"),
		with: {
			user: true,
		},
	});

	if (!admin) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Admin not found",
		});
	}
	return admin;
};

export const getUserByToken = async (token: string) => {
	const userResult = await db.query.invitation.findFirst({
		where: eq(invitation.id, token),
		columns: {
			id: true,
			email: true,
			status: true,
			expiresAt: true,
			role: true,
			inviterId: true,
		},
	});

	if (!userResult) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Invitation not found",
		});
	}

	const userAlreadyExists = await db.query.user.findFirst({
		where: eq(user.email, userResult?.email || ""),
	});

	const { expiresAt, ...rest } = userResult;
	return {
		...rest,
		isExpired: userResult.expiresAt < new Date(),
		userAlreadyExists: !!userAlreadyExists,
	};
};

export const removeUserById = async (userId: string) => {
	await db
		.delete(user)
		.where(eq(user.id, userId))
		.returning()
		.then((res) => res[0]);
};

export const getDokployUrl = async () => {
	if (IS_CLOUD) {
		return "https://app.dokploy.com";
	}
	const settings = await getWebServerSettings();

	if (settings?.host) {
		const protocol = settings?.https ? "https" : "http";
		return `${protocol}://${settings?.host}`;
	}
	return `http://${settings?.serverIp}:${process.env.PORT}`;
};

const TRUSTED_ORIGINS_CACHE_TTL_MS = 60_000;
let trustedOriginsCache: { data: string[]; expiresAt: number } | null = null;

export const invalidateTrustedOriginsCache = () => {
	trustedOriginsCache = null;
};

export const getTrustedOrigins = async () => {
	const runQuery = async () => {
		const rows = await db
			.select({ trustedOrigins: user.trustedOrigins })
			.from(member)
			.innerJoin(user, eq(member.userId, user.id))
			.where(eq(member.role, "owner"));
		return Array.from(new Set(rows.flatMap((r) => r.trustedOrigins ?? [])));
	};

	if (IS_CLOUD) {
		const now = Date.now();
		if (trustedOriginsCache && now < trustedOriginsCache.expiresAt) {
			return trustedOriginsCache.data;
		}
		try {
			const trustedOrigins = await runQuery();
			trustedOriginsCache = {
				data: trustedOrigins,
				expiresAt: now + TRUSTED_ORIGINS_CACHE_TTL_MS,
			};
			return trustedOrigins;
		} catch (error) {
			console.error("Failed to fetch trusted origins:", error);
			return trustedOriginsCache?.data ?? [];
		}
	}

	try {
		return await runQuery();
	} catch (error) {
		console.error("Failed to fetch trusted origins:", error);
		return [];
	}
};

export const getTrustedProviders = async () => {
	try {
		const providers = await db.query.ssoProvider.findMany();
		return providers.map((provider) => provider.providerId);
	} catch (error) {
		return [];
	}
};
