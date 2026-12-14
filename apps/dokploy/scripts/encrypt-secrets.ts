/**
 * Encrypts every sensitive column that is still plaintext and re-encrypts
 * values written with an older encryption scheme. It also runs on every start
 * (migration.ts); running it again only finds what is still pending.
 *
 * Usage:
 *   pnpm encrypt-secrets             encrypt what is pending
 *   pnpm encrypt-secrets --dry-run   only count what is pending
 *   pnpm encrypt-secrets --decrypt   write plaintext back, before downgrading
 *                                    to a version without this encryption
 */
import { dbUrl } from "@dokploy/server/db";
import { encryptStoredSecrets } from "@dokploy/server/db/encrypt-secrets";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { logEncryptSecretsResults } from "./encrypt-secrets-report";

const decrypt = process.argv.includes("--decrypt");
const dryRun = process.argv.includes("--dry-run");

const sql = postgres(dbUrl, { max: 1 });

try {
	const results = await encryptStoredSecrets(drizzle(sql), { decrypt, dryRun });
	logEncryptSecretsResults(results, {
		verb: `${dryRun ? "would be " : ""}${decrypt ? "decrypted" : "encrypted"}`,
	});
	process.exitCode = results.some((result) => result.failed !== 0) ? 1 : 0;
} finally {
	await sql.end();
}
