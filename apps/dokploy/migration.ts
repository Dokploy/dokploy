import { dbUrl } from "@dokploy/server/db";
import { encryptStoredSecrets } from "@dokploy/server/db/encrypt-secrets";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { logEncryptSecretsResults } from "./scripts/encrypt-secrets-report";

const sql = postgres(dbUrl, { max: 1 });
const db = drizzle(sql);

await migrate(db, { migrationsFolder: "drizzle" })
	.then(async () => {
		console.log("Migration complete");
		try {
			logEncryptSecretsResults(await encryptStoredSecrets(db));
		} catch (error) {
			console.error("Encrypting stored secrets failed", error);
		}
		sql.end();
	})
	.catch((error) => {
		console.log("Migration failed", error);
	})
	.finally(() => {
		sql.end();
	});
