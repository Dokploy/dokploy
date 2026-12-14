import {
	decryptValue,
	isCurrentlyEncrypted,
	isEncrypted,
} from "@dokploy/server/lib/encryption";
import { getTableColumns, getTableName, is, type SQL, sql } from "drizzle-orm";
import { type PgColumn, PgTable } from "drizzle-orm/pg-core";
import * as schema from "./schema";
import {
	ENCRYPTED_JSON_KEY,
	type EncryptedColumnKind,
	getEncryptedColumnKind,
	isEncryptedJsonWrapper,
} from "./schema/utils";

interface Executor {
	execute(query: SQL): Promise<unknown>;
	transaction<T>(fn: (tx: Executor) => Promise<T>): Promise<T>;
}

export interface EncryptedColumn {
	table: string;
	column: string;
	primaryKey: string;
	kind: EncryptedColumnKind;
	encode: (value: unknown) => unknown;
}

export interface EncryptSecretsResult {
	table: string;
	column: string;
	changed: number;
	failed: number;
}

const BATCH_SIZE = 500;

export const listEncryptedColumns = (): EncryptedColumn[] => {
	const columns: EncryptedColumn[] = [];
	for (const table of Object.values(schema)) {
		if (!is(table, PgTable)) continue;
		const all = Object.values(getTableColumns(table)) as PgColumn[];
		const primaryKey = all.find((column) => column.primary);
		for (const column of all) {
			const kind = getEncryptedColumnKind(column);
			if (!kind) continue;
			if (!primaryKey) {
				throw new Error(
					`${getTableName(table)}.${column.name} is encrypted but the table has no single-column primary key`,
				);
			}
			columns.push({
				table: getTableName(table),
				column: column.name,
				primaryKey: primaryKey.name,
				kind,
				encode: (value) => column.mapToDriverValue(value),
			});
		}
	}
	return columns;
};

const decodeJson = (value: unknown) =>
	isEncryptedJsonWrapper(value)
		? JSON.parse(decryptValue(value[ENCRYPTED_JSON_KEY] as string))
		: value;

// Returns the value to store, or null when the row is already up to date.
const reencode = (target: EncryptedColumn, raw: unknown): unknown => {
	if (target.kind === "json") {
		if (raw === null) return null;
		const plain = decodeJson(raw);
		const encoded = JSON.parse(target.encode(plain) as string);
		const upToDate =
			isEncryptedJsonWrapper(raw) &&
			isCurrentlyEncrypted(raw[ENCRYPTED_JSON_KEY] as string) &&
			Object.keys(encoded).every(
				(key) => key === ENCRYPTED_JSON_KEY || encoded[key] === raw[key],
			);
		return upToDate ? null : JSON.stringify(encoded);
	}
	const value = raw as string;
	if (target.kind === "lookup") {
		// A token read back as ciphertext and saved again ends up encrypted twice.
		let plain = decryptValue(value);
		for (let depth = 0; depth < 3 && isEncrypted(plain); depth++) {
			plain = decryptValue(plain);
		}
		const encoded = target.encode(plain) as string;
		return encoded === value ? null : encoded;
	}
	return isCurrentlyEncrypted(value)
		? null
		: (target.encode(decryptValue(value)) as string);
};

const decode = (target: EncryptedColumn, raw: unknown): unknown => {
	if (target.kind === "json") {
		return isEncryptedJsonWrapper(raw) ? JSON.stringify(decodeJson(raw)) : null;
	}
	const value = raw as string;
	return isEncrypted(value) ? decryptValue(value) : null;
};

const pendingFilter = (target: EncryptedColumn, decrypt: boolean) => {
	const column = sql.identifier(target.column);
	if (target.kind === "json") {
		return decrypt
			? sql`${column} ? ${ENCRYPTED_JSON_KEY}`
			: sql`${column} IS NOT NULL AND jsonb_typeof(${column}) <> 'null'`;
	}
	if (decrypt) {
		return sql`${column} LIKE 'enc:%'`;
	}
	// Every row is checked, not only plaintext ones: a value under a fallback
	// key (legacy secret, restored backup) must move to the current key.
	return sql`${column} IS NOT NULL AND ${column} <> ''`;
};

const rowsOf = (result: unknown) =>
	(Array.isArray(result)
		? result
		: ((result as { rows?: unknown[] }).rows ?? [])) as Record<
		string,
		unknown
	>[];

const processColumn = async (
	db: Executor,
	target: EncryptedColumn,
	{ decrypt, dryRun }: { decrypt: boolean; dryRun: boolean },
): Promise<EncryptSecretsResult> => {
	const table = sql.identifier(target.table);
	const column = sql.identifier(target.column);
	const pk = sql.identifier(target.primaryKey);
	const isJson = target.kind === "json";
	const cast = isJson ? sql`::jsonb` : sql``;
	// jsonb is read and compared as text so a value that does not round-trip
	// through JSON.parse exactly still matches the row it came from.
	const asText = isJson ? sql`::text` : sql``;
	const result = {
		table: target.table,
		column: target.column,
		changed: 0,
		failed: 0,
	};
	let lastId: string | null = null;

	while (true) {
		const after: SQL = lastId === null ? sql`` : sql` AND ${pk} > ${lastId}`;
		const rows = rowsOf(
			await db.execute(
				sql`SELECT ${pk} AS id, ${column}${asText} AS value FROM ${table} WHERE (${pendingFilter(target, decrypt)})${after} ORDER BY ${pk} LIMIT ${BATCH_SIZE}`,
			),
		);
		if (rows.length === 0) break;
		lastId = String(rows[rows.length - 1]?.id);

		const updates: { id: string; old: unknown; next: unknown }[] = [];
		for (const row of rows) {
			try {
				const value = isJson ? JSON.parse(row.value as string) : row.value;
				const next = decrypt ? decode(target, value) : reencode(target, value);
				if (next !== null) {
					updates.push({ id: String(row.id), old: row.value, next });
				}
			} catch {
				result.failed++;
			}
		}
		if (dryRun) {
			result.changed += updates.length;
			continue;
		}
		await db.transaction(async (tx) => {
			for (const update of updates) {
				// Only overwrite the value that was read, so a concurrent write
				// (or another instance running this) is never clobbered.
				const updated = rowsOf(
					await tx.execute(
						sql`UPDATE ${table} SET ${column} = ${update.next}${cast} WHERE ${pk} = ${update.id} AND ${column}${asText} = ${update.old} RETURNING ${pk}`,
					),
				);
				result.changed += updated.length;
			}
		});
	}
	return result;
};

/**
 * Encrypts every encrypted column's plaintext rows and re-encrypts rows written
 * with an older scheme. Safe to run repeatedly: rows already in the current
 * format are skipped. With decrypt, writes plaintext back (before a downgrade).
 */
export const encryptStoredSecrets = async (
	db: Executor,
	{ decrypt = false, dryRun = false } = {},
) => {
	const results: EncryptSecretsResult[] = [];
	for (const target of listEncryptedColumns()) {
		try {
			results.push(await processColumn(db, target, { decrypt, dryRun }));
		} catch (error) {
			console.error(
				`encrypt-secrets: ${target.table}.${target.column} failed`,
				error,
			);
			results.push({
				table: target.table,
				column: target.column,
				changed: 0,
				failed: -1,
			});
		}
	}
	return results;
};
