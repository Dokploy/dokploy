import {
	decryptValue,
	encryptDeterministic,
	encryptValue,
	isEncrypted,
} from "@dokploy/server/lib/encryption";
import { generatePassword } from "@dokploy/server/templates";
import { faker } from "@faker-js/faker/locale/en";
import { customType, jsonb, text } from "drizzle-orm/pg-core";
import { customAlphabet } from "nanoid";
import { z } from "zod";

const decryptOrPassThrough = (value: string) => {
	try {
		return decryptValue(value);
	} catch {
		// Fail open so a key mismatch (e.g. restoring a backup under a
		// different BETTER_AUTH_SECRET) degrades to showing ciphertext
		// instead of breaking every query that touches the row.
		console.error(
			"Failed to decrypt an encrypted column; returning the raw value. This usually means BETTER_AUTH_SECRET changed after the value was encrypted.",
		);
		return value;
	}
};

export const encryptLookupValue = encryptDeterministic;

export type EncryptedColumnKind = "text" | "lookup" | "json";

const encryptedColumns = new WeakMap<object, EncryptedColumnKind>();

export const getEncryptedColumnKind = (column: object) =>
	encryptedColumns.get(column);

// Wraps a plain text/jsonb builder instead of using customType so drizzle-zod
// and the inferred types still see a string/json column, and the SQL type in
// the migrations stays the same.
const withEncryption = <B extends object>(
	builder: B,
	kind: EncryptedColumnKind,
	toDriver: (value: never) => unknown,
	fromDriver: (value: never) => unknown,
): B => {
	const target = builder as unknown as { build: (table: unknown) => object };
	const build = target.build.bind(builder);
	target.build = (table) => {
		const column = Object.assign(build(table), {
			mapToDriverValue: toDriver,
			mapFromDriverValue: fromDriver,
		});
		encryptedColumns.set(column, kind);
		return column;
	};
	return builder;
};

/**
 * Text column encrypted at rest. Unlike encryptedText, it keeps drizzle-zod's
 * string type and encrypt-secrets backfills it, re-encrypting old rows on start.
 */
export const secretText = <TName extends string>(name: TName) =>
	withEncryption(
		text(name),
		"text",
		(value: string) => encryptValue(value),
		decryptOrPassThrough,
	);

/** secretText that can still be matched with eq(), for random tokens. */
export const secretLookupText = <TName extends string>(name: TName) =>
	withEncryption(
		text(name),
		"lookup",
		encryptLookupValue,
		decryptOrPassThrough,
	);

export const ENCRYPTED_JSON_KEY = "$enc";

export const isEncryptedJsonWrapper = (
	value: unknown,
): value is Record<string, string> => {
	const inner = (value as Record<string, unknown> | null)?.[ENCRYPTED_JSON_KEY];
	return typeof inner === "string" && isEncrypted(inner);
};

/**
 * jsonb column stored as {"$enc": "<ciphertext of the JSON>"}. Keeping the jsonb
 * type means no column migration. Fields in lookupKeys are also stored next to
 * it with deterministic encryption, so SQL can still match them.
 */
export const secretJson =
	<T>({ lookupKeys = [] }: { lookupKeys?: string[] } = {}) =>
	<TName extends string>(name: TName) =>
		withEncryption(
			jsonb(name).$type<T>(),
			"json",
			(value: T) => {
				// A wrapper that failed to decrypt on read must not be wrapped again.
				if (isEncryptedJsonWrapper(value)) {
					return JSON.stringify(value);
				}
				const wrapper: Record<string, string> = {
					[ENCRYPTED_JSON_KEY]: encryptValue(JSON.stringify(value)),
				};
				for (const key of lookupKeys) {
					const field = (value as Record<string, unknown> | null)?.[key];
					if (typeof field === "string") {
						wrapper[key] = encryptLookupValue(field);
					}
				}
				return JSON.stringify(wrapper);
			},
			(raw: unknown) => {
				let parsed = raw;
				// Same leniency as drizzle's jsonb mapper for strings that are not JSON.
				if (typeof raw === "string") {
					try {
						parsed = JSON.parse(raw);
					} catch {}
				}
				if (!isEncryptedJsonWrapper(parsed)) {
					return parsed;
				}
				const encrypted = parsed[ENCRYPTED_JSON_KEY] as string;
				const decrypted = decryptOrPassThrough(encrypted);
				return decrypted === encrypted ? parsed : JSON.parse(decrypted);
			},
		);

/**
 * Text column encrypted at rest (AES-256-GCM, key derived from
 * BETTER_AUTH_SECRET). Legacy plaintext values are passed through on read
 * and get encrypted the next time they are written.
 */
export const encryptedText = customType<{ data: string; driverData: string }>({
	dataType() {
		return "text";
	},
	toDriver(value) {
		return encryptValue(value);
	},
	fromDriver(value) {
		try {
			return decryptValue(value);
		} catch {
			// Fail open so a key mismatch (e.g. restoring a backup under a
			// different BETTER_AUTH_SECRET) degrades to showing ciphertext
			// instead of breaking every query that touches the row.
			console.error(
				"Failed to decrypt an encrypted column; returning the raw value. This usually means BETTER_AUTH_SECRET changed after the value was encrypted.",
			);
			return value;
		}
	},
});

const alphabet = "abcdefghijklmnopqrstuvwxyz123456789";

const customNanoid = customAlphabet(alphabet, 6);

/** App name: letters, numbers, dots, underscores, hyphens only (no spaces). Safe for shell/Docker. */
export const APP_NAME_REGEX = /^[a-zA-Z0-9._-]+$/;

export const APP_NAME_MESSAGE =
	"App name can only contain letters, numbers, dots, underscores and hyphens";

/** Docker volume name: must start alphanumeric, then letters/numbers/._- only. Safe for shell. */
export const VOLUME_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;

export const VOLUME_NAME_MESSAGE =
	"Volume name must start with a letter or number and contain only letters, numbers, dots, underscores and hyphens";

/** Database password: blocks shell-dangerous characters like $ ! ' " \ / and spaces. */
export const DATABASE_PASSWORD_REGEX =
	/^[a-zA-Z0-9@#%^&*()_+\-=[\]{}|;:,.<>?~`]*$/;

export const DATABASE_PASSWORD_MESSAGE =
	"Password contains invalid characters. Please avoid: $ ! ' \" \\ / and space characters for database compatibility";

export const optionalShmSizeSchema = z
	.string()
	.regex(/^[1-9]\d*$/, "SHM size must be a positive integer in bytes")
	.refine(
		(value) => Number.isSafeInteger(Number(value)),
		"SHM size must be a safe integer in bytes",
	)
	.optional();
export const BUILD_PATH_REGEX = /^([a-zA-Z0-9._@+/][a-zA-Z0-9._@+/-]*)?$/;

export const BUILD_PATH_MESSAGE =
	"Path can only contain letters, numbers and . _ - @ + / (no spaces, no leading '-', no '..')";

export const isSafeBuildPath = (value: string) =>
	BUILD_PATH_REGEX.test(value) && !value.split("/").includes("..");

export const BUILD_TOKEN_REGEX = /^([a-zA-Z0-9][a-zA-Z0-9._-]*)?$/;

export const BUILD_TOKEN_MESSAGE =
	"Can only contain letters, numbers, dots, underscores and hyphens";

export const generateAppName = (type: string) => {
	const verb = faker.hacker.verb().replace(/ /g, "-");
	const adjective = faker.hacker.adjective().replace(/ /g, "-");
	const noun = faker.hacker.noun().replace(/ /g, "-");
	const randomFakerElement = `${verb}-${adjective}-${noun}`;
	const nanoidPart = customNanoid();
	return `${type}-${randomFakerElement}-${nanoidPart}`;
};

export const cleanAppName = (appName?: string) => {
	if (!appName) {
		return appName?.toLowerCase();
	}
	return appName.trim().replace(/ /g, "-").toLowerCase();
};

export const buildAppName = (type: string, baseAppName?: string) => {
	if (baseAppName) {
		return `${cleanAppName(baseAppName)}-${generatePassword(6)}`;
	}
	return generateAppName(type);
};
