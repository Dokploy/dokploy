import {
	createCipheriv,
	createDecipheriv,
	createHmac,
	randomBytes,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { paths } from "@dokploy/server/constants";
import { betterAuthSecret, HARDCODED_LEGACY_SECRET } from "./auth-secret";
import { encryptionSecret } from "./encryption-secret";

export const ENCRYPTION_KEY_BACKUP_FILE = "encryption.key";

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

const deriveKey = (secret: string) =>
	createHmac("sha256", secret).update("dokploy:db-encryption:v1").digest();

const primaryKey = deriveKey(encryptionSecret ?? betterAuthSecret);

// Installs that adopt a dedicated ENCRYPTION_KEY still hold values encrypted
// with the auth-secret-derived key; keep it as a decrypt fallback so they
// lazily re-encrypt on the next write instead of becoming unreadable.
const decryptionKeys = encryptionSecret
	? [primaryKey, deriveKey(betterAuthSecret)]
	: [primaryKey];

// Values written before leaving the hardcoded secret; decrypt-only, and that secret is public anyway.
const legacyKey = deriveKey(HARDCODED_LEGACY_SECRET);
const legacyFallbackKeys = decryptionKeys.some((key) => key.equals(legacyKey))
	? []
	: [legacyKey];

// Derived keys only — never the raw secrets. A leaked key can decrypt
// stored values, but the raw BETTER_AUTH_SECRET could also forge sessions.
export const exportEncryptionKeys = () =>
	decryptionKeys.map((key) => key.toString("hex")).join("\n");

let restoredKeys: Buffer[] | undefined;

// A restore swaps the key file in place; forget the keys read from the previous one.
export const resetRestoredKeys = () => {
	restoredKeys = undefined;
};

// A backup created with "include encryption key" places the original
// server's keys at BASE_PATH when restored; use them as a last-resort
// decryption fallback so restored values keep working on the new server.
const loadRestoredKeys = (): Buffer[] => {
	if (restoredKeys?.length) {
		return restoredKeys;
	}
	try {
		const { BASE_PATH } = paths();
		const keys = readFileSync(
			join(BASE_PATH, ENCRYPTION_KEY_BACKUP_FILE),
			"utf8",
		)
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean)
			.map((hex) => Buffer.from(hex, "hex"))
			.filter(
				(key) =>
					key.length === 32 && !decryptionKeys.some((own) => own.equals(key)),
			);
		if (keys.length) {
			restoredKeys = keys;
		}
	} catch {
		// No restored key file present.
	}
	return restoredKeys ?? [];
};

interface EncryptionScheme {
	encrypt(value: string, deterministic: boolean): string;
	decrypt(payload: string): string;
	usesPrimaryKey(payload: string): boolean;
}

// Deterministic mode derives the IV from the value, so equal inputs give equal
// ciphertexts and a column can still be looked up with eq(). Only for random
// tokens: it reveals which rows share a value.
const deterministicIvKey = createHmac("sha256", primaryKey)
	.update("dokploy:db-encryption:v1:deterministic-iv")
	.digest();

const aes256GcmDecrypt = (encoded: string, key: Buffer): string | null => {
	const payload = Buffer.from(encoded, "base64");
	try {
		const decipher = createDecipheriv(
			"aes-256-gcm",
			key,
			payload.subarray(0, IV_LENGTH),
		);
		decipher.setAuthTag(
			payload.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH),
		);
		return Buffer.concat([
			decipher.update(payload.subarray(IV_LENGTH + AUTH_TAG_LENGTH)),
			decipher.final(),
		]).toString("utf8");
	} catch {
		return null;
	}
};

const aes256GcmV1: EncryptionScheme = {
	encrypt(value, deterministic) {
		const iv = deterministic
			? createHmac("sha256", deterministicIvKey)
					.update(value)
					.digest()
					.subarray(0, IV_LENGTH)
			: randomBytes(IV_LENGTH);
		const cipher = createCipheriv("aes-256-gcm", primaryKey, iv);
		const encrypted = Buffer.concat([
			cipher.update(value, "utf8"),
			cipher.final(),
		]);
		return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString(
			"base64",
		);
	},
	decrypt(encoded) {
		const keys = [
			...decryptionKeys,
			...legacyFallbackKeys,
			...loadRestoredKeys(),
		];
		for (const key of keys) {
			const plain = aes256GcmDecrypt(encoded, key);
			if (plain !== null) return plain;
		}
		throw new Error(
			"Failed to decrypt a stored secret. This usually means ENCRYPTION_KEY or BETTER_AUTH_SECRET changed after the value was encrypted.",
		);
	},
	usesPrimaryKey: (encoded) => aes256GcmDecrypt(encoded, primaryKey) !== null,
};

// Every stored value is tagged "enc:<scheme>:". To switch algorithms, add a
// scheme and point CURRENT_SCHEME at it: new writes use it, old values still
// decrypt, and `encrypt-secrets` re-encrypts them on the next start.
const SCHEMES: Record<string, EncryptionScheme> = { v1: aes256GcmV1 };
const CURRENT_SCHEME = "v1";

export const CURRENT_ENCRYPTION_PREFIX = `enc:${CURRENT_SCHEME}:`;
const ENCRYPTED_PATTERN = /^enc:(v\d+):/;

export const isEncrypted = (value: string) => ENCRYPTED_PATTERN.test(value);

// Current scheme and current key: values left under a fallback key (legacy,
// auth-secret or restored) need re-encrypting before that key goes away.
export const isCurrentlyEncrypted = (value: string) =>
	value.startsWith(CURRENT_ENCRYPTION_PREFIX) &&
	(SCHEMES[CURRENT_SCHEME] as EncryptionScheme).usesPrimaryKey(
		value.slice(CURRENT_ENCRYPTION_PREFIX.length),
	);

const encryptWithCurrentScheme = (value: string, deterministic: boolean) => {
	const scheme = SCHEMES[CURRENT_SCHEME] as EncryptionScheme;
	return `${CURRENT_ENCRYPTION_PREFIX}${scheme.encrypt(value, deterministic)}`;
};

export const encryptValue = (value: string): string =>
	!value || isEncrypted(value) ? value : encryptWithCurrentScheme(value, false);

// Always encrypts, even input that looks like ciphertext: lookup values come
// from requests, and passing "enc:..." through would let a leaked ciphertext
// match its row as if it were the token.
export const encryptDeterministic = (value: string): string =>
	value ? encryptWithCurrentScheme(value, true) : value;

export const decryptValue = (value: string): string => {
	const match = value ? ENCRYPTED_PATTERN.exec(value) : null;
	if (!match) {
		return value;
	}
	const scheme = SCHEMES[match[1] as string];
	if (!scheme) {
		throw new Error(
			`Stored secret uses unknown encryption scheme "${match[1]}"; it was written by a newer Dokploy version.`,
		);
	}
	return scheme.decrypt(value.slice(match[0].length));
};
