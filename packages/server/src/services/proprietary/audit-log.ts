import { db } from "@dokploy/server/db";
import type {
	AuditAction,
	AuditResourceType,
	AuditStatus,
} from "@dokploy/server/db/schema";
import {
	apikey,
	auditLog,
	member,
	oauthClient,
	user,
} from "@dokploy/server/db/schema";
import {
	type AuditStreamEvent,
	emitAuditEvent,
	redactAuditValue,
} from "@dokploy/server/lib/audit-stream";
import { hasValidLicense } from "@dokploy/server/services/proprietary/license-key";
import { and, desc, eq, gte, ilike, inArray, lte, or } from "drizzle-orm";
import { type AuditSnapshot, getAuditChanges } from "./audit-changes";

export type { AuditAction, AuditResourceType };

export interface CreateAuditLogInput {
	organizationId: string;
	userId: string | null;
	userEmail: string;
	userRole: string;
	action: AuditAction;
	resourceType: AuditResourceType;
	resourceId?: string;
	resourceName?: string;
	metadata?: Record<string, unknown>;
	requestId?: string;
	status?: AuditStatus;
	operation?: string;
	request?: Pick<
		Partial<AuditStreamEvent>,
		| "ip"
		| "userAgent"
		| "authMethod"
		| "apiKeyId"
		| "oauthClientId"
		| "impersonatedBy"
	>;
	snapshot?: AuditSnapshot;
}

const findAuthClient = async (request: CreateAuditLogInput["request"]) => {
	if (request?.apiKeyId) {
		const key = await db.query.apikey.findFirst({
			where: eq(apikey.id, request.apiKeyId),
			columns: { name: true },
		});
		return { id: request.apiKeyId, name: key?.name };
	}
	if (request?.oauthClientId) {
		const [client] = await db
			.select({ name: oauthClient.name })
			.from(oauthClient)
			.where(eq(oauthClient.clientId, request.oauthClientId));
		return { id: request.oauthClientId, name: client?.name };
	}
	return undefined;
};

/**
 * Creates an audit log entry. Fire-and-forget safe — errors are swallowed
 * so a logging failure never breaks the main operation.
 */
export const createAuditLog = async ({
	request,
	snapshot,
	status = "success",
	operation,
	...input
}: CreateAuditLogInput) => {
	const metadata = redactAuditValue(input.metadata);
	emitAuditEvent({ source: "domain", ...input, metadata });
	try {
		const licensed = await hasValidLicense(input.organizationId);
		if (!licensed) return;

		const [authClient, changes] = await Promise.all([
			findAuthClient(request),
			// A denied caller may not have access to the row in the snapshot.
			snapshot &&
			status === "success" &&
			(input.action === "update" || input.action === "move")
				? getAuditChanges(snapshot)
				: undefined,
		]);

		await db.insert(auditLog).values({
			organizationId: input.organizationId,
			userId: input.userId,
			userEmail: input.userEmail,
			userRole: input.userRole,
			action: input.action,
			resourceType: input.resourceType,
			resourceId: input.resourceId,
			resourceName: input.resourceName,
			metadata: metadata ? JSON.stringify(metadata) : undefined,
			status,
			operation,
			ip: request?.ip,
			userAgent: request?.userAgent?.slice(0, 512),
			authMethod: request?.authMethod,
			authClientId: authClient?.id,
			authClientName: authClient?.name,
			impersonatedBy: request?.impersonatedBy,
			changes: changes?.length ? changes : undefined,
		});
	} catch (err) {
		console.error("[audit-log] Failed to create audit log entry:", err);
	}
};

type AccountAuditEvent = Pick<
	CreateAuditLogInput,
	| "action"
	| "resourceType"
	| "resourceId"
	| "resourceName"
	| "metadata"
	| "operation"
	| "status"
	| "request"
>;

/** An account is shared by all its organizations, so each of them gets the event. */
export const auditAccountEvent = async (
	account: { userId: string } | { email: string },
	event: AccountAuditEvent,
) => {
	try {
		const memberships = await db
			.select({
				organizationId: member.organizationId,
				role: member.role,
				userId: user.id,
				email: user.email,
			})
			.from(member)
			.innerJoin(user, eq(member.userId, user.id))
			.where(
				"userId" in account
					? eq(user.id, account.userId)
					: eq(user.email, account.email.trim().toLowerCase()),
			);

		await Promise.all(
			memberships.map((membership) =>
				createAuditLog({
					organizationId: membership.organizationId,
					userId: membership.userId,
					userEmail: membership.email,
					userRole: membership.role,
					...event,
				}),
			),
		);
	} catch (err) {
		console.error("[audit-log] Failed to audit an account event:", err);
	}
};

export interface GetAuditLogsInput {
	organizationId: string;
	userId?: string;
	userEmail?: string;
	resourceName?: string;
	search?: string;
	action?: AuditAction;
	resourceType?: AuditResourceType;
	status?: AuditStatus;
	from?: Date;
	to?: Date;
	limit?: number;
	offset?: number;
}

export const findAuditLogById = (id: string, organizationId: string) =>
	db.query.auditLog.findFirst({
		where: and(
			eq(auditLog.id, id),
			eq(auditLog.organizationId, organizationId),
		),
	});

export const getAuditLogs = async (input: GetAuditLogsInput) => {
	const {
		organizationId,
		userId,
		userEmail,
		resourceName,
		search,
		action,
		resourceType,
		status,
		from,
		to,
		limit = 50,
		offset = 0,
	} = input;

	const conditions = [eq(auditLog.organizationId, organizationId)];

	if (userId) conditions.push(eq(auditLog.userId, userId));
	if (userEmail) conditions.push(ilike(auditLog.userEmail, `%${userEmail}%`));
	if (resourceName)
		conditions.push(ilike(auditLog.resourceName, `%${resourceName}%`));
	if (search) {
		conditions.push(
			or(
				ilike(auditLog.userEmail, `%${search}%`),
				ilike(auditLog.resourceName, `%${search}%`),
				ilike(auditLog.ip, `%${search}%`),
			)!,
		);
	}
	if (action) conditions.push(eq(auditLog.action, action));
	if (resourceType === "service") {
		conditions.push(
			inArray(auditLog.resourceType, ["service", "application", "compose"]),
		);
	} else if (resourceType) {
		conditions.push(eq(auditLog.resourceType, resourceType));
	}
	if (status) conditions.push(eq(auditLog.status, status));
	if (from) conditions.push(gte(auditLog.createdAt, from));
	if (to) conditions.push(lte(auditLog.createdAt, to));

	const [logs, total] = await Promise.all([
		db.query.auditLog.findMany({
			where: and(...conditions),
			orderBy: [desc(auditLog.createdAt), desc(auditLog.id)],
			limit,
			offset,
		}),
		db.$count(auditLog, and(...conditions)),
	]);

	return { logs, total };
};
