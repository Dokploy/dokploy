import { db } from "@dokploy/server/db";
import * as schema from "@dokploy/server/db/schema";
import { redactAuditValue } from "@dokploy/server/lib/audit-stream";
import { parse } from "dotenv";
import { and, eq, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";

export type AuditChange =
	| { field: string; before: unknown; after: unknown }
	| { field: string; redacted: true }
	| { field: string; added: string[]; removed: string[]; changed: string[] };

type AuditRow = Record<string, unknown>;

export interface AuditSnapshot {
	id?: string;
	row: AuditRow;
	readCurrent: () => Promise<AuditRow | undefined>;
}

interface AuditActor {
	userId: string;
	organizationId: string;
}

const AUDITED_ROWS: Record<
	string,
	{ table: PgTable; column: PgColumn; idKey: string }
> = Object.fromEntries(
	(
		[
			["application", schema.applications, "applicationId"],
			["compose", schema.compose, "composeId"],
			["postgres", schema.postgres, "postgresId"],
			["mysql", schema.mysql, "mysqlId"],
			["mariadb", schema.mariadb, "mariadbId"],
			["mongo", schema.mongo, "mongoId"],
			["redis", schema.redis, "redisId"],
			["libsql", schema.libsql, "libsqlId"],
			["kubernetes", schema.kubernetes, "kubernetesId"],
			["project", schema.projects, "projectId"],
			["environment", schema.environments, "environmentId"],
			["server", schema.server, "serverId"],
			["domain", schema.domains, "domainId"],
			["port", schema.ports, "portId"],
			["redirects", schema.redirects, "redirectId"],
			["security", schema.security, "securityId"],
			["mounts", schema.mounts, "mountId"],
			["schedule", schema.schedules, "scheduleId"],
			["backup", schema.backups, "backupId"],
			["volumeBackups", schema.volumeBackups, "volumeBackupId"],
			["destination", schema.destinations, "destinationId"],
			["registry", schema.registry, "registryId"],
			["certificates", schema.certificates, "certificateId"],
			["sshKey", schema.sshKeys, "sshKeyId"],
			["notification", schema.notifications, "notificationId"],
			["tag", schema.tags, "tagId"],
		] as const
	).map(([router, table, idKey]) => [
		router,
		{
			table,
			column: (table as unknown as Record<string, PgColumn>)[idKey]!,
			idKey,
		},
	]),
);

const ENV_FIELD = /^(preview)?(env|buildArgs|buildSecrets)$/i;
// Free text where a secret can't be told apart.
const OPAQUE_FIELD = /^(script|args)$/i;
const IGNORED_FIELDS = new Set([
	"applicationStatus",
	"composeStatus",
	"serverStatus",
	"updatedAt",
	"lastSessionAt",
]);

const readRow = async (table: PgTable, where?: SQL) => {
	const [row] = await db.select().from(table).where(where).limit(1);
	return row as AuditRow | undefined;
};

const readCustomRole = async (organizationId: string, role: string) => {
	const rows = await db
		.select()
		.from(schema.organizationRole)
		.where(
			and(
				eq(schema.organizationRole.organizationId, organizationId),
				eq(schema.organizationRole.role, role),
			),
		);
	if (!rows[0]) return undefined;
	return {
		role,
		permissions: Object.assign(
			{},
			...rows.map(({ permission }) => JSON.parse(permission)),
		),
		allowedDomains: rows[0].allowedDomains,
		requireHttps: rows[0].requireHttps,
	};
};

const SETTINGS_ROUTERS = new Set(["settings", "whitelabeling", "admin", "mcp"]);

const findAuditTarget = (
	path: string,
	input: AuditRow,
	actor: AuditActor,
):
	| (Pick<AuditSnapshot, "id" | "readCurrent"> & {
			readBefore?: AuditSnapshot["readCurrent"];
	  })
	| undefined => {
	const text = (key: string) =>
		typeof input[key] === "string" ? (input[key] as string) : undefined;
	const [router = ""] = path.split(".");

	if (path === "user.update") {
		return {
			id: actor.userId,
			readCurrent: () => readRow(schema.user, eq(schema.user.id, actor.userId)),
		};
	}
	if (path === "user.assignPermissions" && text("id")) {
		return {
			id: text("id"),
			readCurrent: () =>
				readRow(
					schema.member,
					and(
						eq(schema.member.userId, text("id")!),
						eq(schema.member.organizationId, actor.organizationId),
					),
				),
		};
	}
	if (path === "organization.updateMemberRole" && text("memberId")) {
		return {
			id: text("memberId"),
			readCurrent: () =>
				readRow(schema.member, eq(schema.member.id, text("memberId")!)),
		};
	}
	if (path === "customRole.update" && text("roleName")) {
		const role = text("roleName")!;
		return {
			readBefore: () => readCustomRole(actor.organizationId, role),
			readCurrent: () =>
				readCustomRole(actor.organizationId, text("newRoleName") ?? role),
		};
	}
	if (router === "sso" && text("providerId")) {
		return {
			readCurrent: () =>
				readRow(
					schema.ssoProvider,
					eq(schema.ssoProvider.providerId, text("providerId")!),
				),
		};
	}
	if (SETTINGS_ROUTERS.has(router)) {
		const serverId = text("serverId");
		return {
			id: serverId,
			readCurrent: () =>
				serverId
					? readRow(schema.server, eq(schema.server.serverId, serverId))
					: readRow(schema.webServerSettings),
		};
	}

	const target = AUDITED_ROWS[router];
	const id = target && text(target.idKey);
	if (!target || !id) return undefined;
	return {
		id,
		readCurrent: () => readRow(target.table, eq(target.column, id)),
	};
};

const diffEnv = (field: string, before: unknown, after: unknown) => {
	const old = parse(String(before ?? ""));
	const next = parse(String(after ?? ""));
	const change = {
		field,
		added: Object.keys(next).filter((key) => !(key in old)),
		removed: Object.keys(old).filter((key) => !(key in next)),
		changed: Object.keys(next).filter(
			(key) => key in old && old[key] !== next[key],
		),
	};
	return change.added.length || change.removed.length || change.changed.length
		? change
		: { field, redacted: true as const };
};

// Forms save untouched empty fields as "" over null.
const serialize = (value: unknown) =>
	JSON.stringify(value === "" ? null : (value ?? null));

const isPlainObject = (value: unknown): value is AuditRow =>
	!!value && Object.getPrototypeOf(value) === Object.prototype;

const isTextList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((item) => typeof item === "string");

// SSO providers keep their config as serialized JSON, with the client secret inside.
const parseObject = (value: unknown) => {
	if (typeof value !== "string" || !value.startsWith("{")) return value;
	try {
		return JSON.parse(value);
	} catch {
		return value;
	}
};

const diffField = (
	field: string,
	before: unknown,
	after: unknown,
): AuditChange => {
	const key = field.split(".").at(-1) ?? field;
	if (ENV_FIELD.test(key)) return diffEnv(field, before, after);

	const old = redactAuditValue(before, key) ?? null;
	const next = redactAuditValue(after, key) ?? null;
	if (
		OPAQUE_FIELD.test(key) ||
		old === "[redacted]" ||
		next === "[redacted]" ||
		// The part that changed was redacted.
		JSON.stringify(old) === JSON.stringify(next)
	) {
		return { field, redacted: true };
	}
	if (isTextList(old ?? []) && isTextList(next ?? [])) {
		const oldItems = (old ?? []) as string[];
		const nextItems = (next ?? []) as string[];
		const added = nextItems.filter((item) => !oldItems.includes(item));
		const removed = oldItems.filter((item) => !nextItems.includes(item));
		if (added.length || removed.length) {
			return { field, added, removed, changed: [] };
		}
	}
	return { field, before: old, after: next };
};

export const diffAuditRows = (
	before: AuditRow,
	after: AuditRow,
	parent = "",
): AuditChange[] =>
	[...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(
		(key) => {
			if (!parent && IGNORED_FIELDS.has(key)) return [];
			const old = parseObject(before[key]);
			const next = parseObject(after[key]);
			if (serialize(old) === serialize(next)) return [];

			const field = parent ? `${parent}.${key}` : key;
			const isSecret =
				redactAuditValue("value", key) === "[redacted]" ||
				ENV_FIELD.test(key) ||
				OPAQUE_FIELD.test(key);
			if (!isSecret && isPlainObject(old) && isPlainObject(next)) {
				return diffAuditRows(old, next, field);
			}
			return [diffField(field, old, next)];
		},
	);

export const takeAuditSnapshot = async (
	path: string,
	getInput: () => Promise<unknown>,
	actor: AuditActor,
): Promise<AuditSnapshot | undefined> => {
	try {
		const target = findAuditTarget(
			path,
			((await getInput()) ?? {}) as AuditRow,
			actor,
		);
		if (!target) return undefined;
		const { id, readCurrent, readBefore = readCurrent } = target;
		const row = await readBefore();
		return row && { id, row, readCurrent };
	} catch {
		return undefined;
	}
};

export const getAuditChanges = async ({ row, readCurrent }: AuditSnapshot) => {
	const current = await readCurrent();
	return current ? diffAuditRows(row, current) : [];
};
