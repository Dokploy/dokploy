// Usage: pnpm encrypt-secrets [--dry-run | --decrypt]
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
