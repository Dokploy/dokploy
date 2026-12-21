import { createCipheriv, randomBytes } from "node:crypto";
import { listEncryptedColumns } from "@dokploy/server/db/encrypt-secrets";
import {
	applications,
	compose,
	custom,
	dnsProvider,
	registry,
	server,
} from "@dokploy/server/db/schema";
import {
	ENCRYPTED_JSON_KEY,
	encryptLookupValue,
	lookupJsonMatches,
	lookupTextMatches,
} from "@dokploy/server/db/schema/utils";
import {
	decryptValue,
	encryptDeterministic,
	encryptValue,
	isCurrentlyEncrypted,
	isEncrypted,
} from "@dokploy/server/lib/encryption";
import { eq } from "drizzle-orm";
import { PgDialect, QueryBuilder } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import { createInsertSchema } from "drizzle-zod";
import { describe, expect, it } from "vitest";

const EXPECTED_COLUMNS = [
	"account.access_token",
	"account.id_token",
	"account.refresh_token",
	"ai.apiKey",
	"application.customGitUrl",
	"application.password",
	"application.refreshToken",
	"backup.metadata",
	"bitbucket.apiToken",
	"bitbucket.appPassword",
	"certificate.privateKey",
	"compose.customGitUrl",
	"compose.refreshToken",
	"custom.endpoint",
	"custom.headers",
	"destination.secretAccessKey",
	"discord.webhookUrl",
	"dns_provider.config",
	"email.password",
	"gitea.access_token",
	"gitea.client_secret",
	"gitea.refresh_token",
	"github.githubClientSecret",
	"github.githubPrivateKey",
	"github.githubWebhookSecret",
	"gitlab.access_token",
	"gitlab.refresh_token",
	"gitlab.secret",
	"gotify.appToken",
	"lark.webhookUrl",
	"libsql.databasePassword",
	"mariadb.databasePassword",
	"mariadb.rootPassword",
	"mattermost.webhookUrl",
	"mongo.databasePassword",
	"mount.content",
	"mysql.databasePassword",
	"mysql.rootPassword",
	"ntfy.accessToken",
	"postgres.databasePassword",
	"pushover.apiToken",
	"pushover.userKey",
	"redis.password",
	"registry.password",
	"resend.apiKey",
	"scim_provider.scim_token",
	"security.password",
	"server.agentConfig",
	"slack.webhookUrl",
	"sso_provider.oidc_config",
	"sso_provider.saml_config",
	"teams.webhookUrl",
	"telegram.botToken",
	"user.licenseKey",
	"vault_provider.config",
	"webServerSettings.agentConfig",
	"webServerSettings.sshPrivateKey",
];

const qb = new QueryBuilder();

describe("encrypted columns", () => {
	it("covers every sensitive column", () => {
		const found = listEncryptedColumns()
			.map(({ table, column }) => `${table}.${column}`)
			.sort();
		expect(found).toEqual([...EXPECTED_COLUMNS].sort());
	});

	it("keeps string validation in the generated zod schemas", () => {
		const schema = createInsertSchema(registry);
		expect(schema.shape.password.safeParse(123).success).toBe(false);
		expect(schema.shape.password.safeParse("secret").success).toBe(true);
	});

	it("treats values under any key but the primary as pending re-encryption", () => {
		const iv = randomBytes(12);
		const cipher = createCipheriv("aes-256-gcm", randomBytes(32), iv);
		const body = Buffer.concat([cipher.update("other"), cipher.final()]);
		const foreign = `enc:v1:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`;

		expect(isCurrentlyEncrypted(foreign)).toBe(false);
		expect(isCurrentlyEncrypted(encryptValue("other"))).toBe(true);
	});

	it("encrypts text columns on write and decrypts them on read", () => {
		const stored = registry.password.mapToDriverValue("hunter2") as string;
		expect(isCurrentlyEncrypted(stored)).toBe(true);
		expect(stored).not.toContain("hunter2");
		expect(registry.password.mapFromDriverValue(stored)).toBe("hunter2");
	});

	it("reads legacy plaintext rows as they are", () => {
		expect(registry.password.mapFromDriverValue("legacy")).toBe("legacy");
		const legacyConfig = { apiToken: "plain" };
		expect(dnsProvider.config.mapFromDriverValue(legacyConfig)).toEqual(
			legacyConfig,
		);
	});

	it("lets eq() match lookup columns by their ciphertext", () => {
		const token = "Xk3dFfx9_refresh";
		const query = qb
			.select()
			.from(applications)
			.where(eq(applications.refreshToken, token))
			.toSQL();
		const stored = applications.refreshToken.mapToDriverValue(token);
		expect(query.params).toContain(stored);
		expect(stored).not.toBe(token);
		expect(compose.refreshToken.mapToDriverValue(token)).toBe(stored);
		expect(applications.refreshToken.mapFromDriverValue(stored)).toBe(token);
	});

	it("stores the agentConfig default encrypted when a row omits it", () => {
		const query = drizzle
			.mock()
			.insert(server)
			.values({
				name: "s",
				ipAddress: "10.0.0.1",
				port: 22,
				username: "root",
				appName: "s",
				organizationId: "org",
			} as never)
			.toSQL();
		const config = query.params.find(
			(param) =>
				typeof param === "string" && param.includes(ENCRYPTED_JSON_KEY),
		);
		expect(config).toBeDefined();
		expect(config).not.toContain("retentionDays");
	});

	it("never accepts a stored ciphertext as a lookup token", () => {
		const stored = applications.refreshToken.mapToDriverValue("token-1");
		expect(applications.refreshToken.mapToDriverValue(stored)).not.toBe(stored);
		expect(encryptLookupValue(stored as string)).not.toBe(stored);
	});

	it("does not wrap an undecryptable json wrapper twice", () => {
		const wrapper = { [ENCRYPTED_JSON_KEY]: "enc:v1:bm90LXJlYWwta2V5" };
		expect(
			JSON.parse(
				dnsProvider.config.mapToDriverValue(wrapper as never) as string,
			),
		).toEqual(wrapper);
	});

	it("treats a user json key named $enc as plain data", () => {
		const headers = { [ENCRYPTED_JSON_KEY]: "not ciphertext", A: "b" };
		expect(custom.headers.mapFromDriverValue(headers)).toEqual(headers);
	});

	it("wraps json columns and keeps lookup keys matchable", () => {
		const config = {
			url: "https://dokploy.example/api/agent/metrics",
			token: "agent-token",
			interval: 60,
			headers: "Authorization: Bearer x",
			retentionDays: 30,
			thresholds: { cpu: 80, memory: 90 },
		};
		const stored = JSON.parse(
			server.agentConfig.mapToDriverValue(config) as string,
		);
		expect(Object.keys(stored).sort()).toEqual([ENCRYPTED_JSON_KEY, "token"]);
		expect(JSON.stringify(stored)).not.toContain("agent-token");
		expect(stored.token).toBe(encryptLookupValue("agent-token"));
		expect(server.agentConfig.mapFromDriverValue(stored)).toEqual(config);
		expect(
			server.agentConfig.mapFromDriverValue(JSON.stringify(stored)),
		).toEqual(config);
	});
});

describe("encryption schemes", () => {
	it("deterministic mode gives equal ciphertexts that still decrypt", () => {
		const a = encryptDeterministic("token");
		expect(encryptDeterministic("token")).toBe(a);
		expect(encryptDeterministic("other")).not.toBe(a);
		expect(decryptValue(a)).toBe("token");
	});

	it("treats any enc:vN: value as encrypted and refuses unknown schemes", () => {
		const future = "enc:v9:AAAA";
		expect(isEncrypted(future)).toBe(true);
		expect(isCurrentlyEncrypted(future)).toBe(false);
		expect(encryptValue(future)).toBe(future);
		expect(() => decryptValue(future)).toThrow(/unknown encryption scheme/);
	});
});

describe("lookup matching", () => {
	const dialect = new PgDialect();

	it("matches the encrypted token or a not yet encrypted row, never ciphertext", () => {
		const query = dialect.sqlToQuery(
			lookupTextMatches(applications.refreshToken, "token"),
		);
		expect(query.sql).toBe(
			`("application"."refreshToken" = $1 OR ("application"."refreshToken" = $2 AND "application"."refreshToken" NOT LIKE 'enc:%'))`,
		);
		expect(query.params).toEqual([encryptLookupValue("token"), "token"]);
	});

	it("only falls back to plaintext for unwrapped json rows", () => {
		const query = dialect.sqlToQuery(
			lookupJsonMatches(server.agentConfig, "token", "token"),
		);
		expect(query.sql).toContain(`NOT ("server"."agentConfig" ? $5)`);
		expect(query.params).toEqual([
			"token",
			encryptLookupValue("token"),
			"token",
			"token",
			ENCRYPTED_JSON_KEY,
		]);
	});
});
