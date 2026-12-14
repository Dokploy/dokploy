import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
	DEMO_MASK,
	redactDemoResponse,
} from "@/server/api/utils/demo-redaction";

describe("redactDemoResponse", () => {
	it("masks credentials and keeps ids, dates, flags and empty values", () => {
		expect(
			redactDemoResponse({
				destinationId: "destination-1",
				accessKey: "AKIADEMO",
				secretAccessKey: "s3-secret",
				bucket: "backups",
				encryptionKey: "",
				apiKey: "sk-live",
				databasePassword: null,
				tokenExpiresAt: "2026-01-01T00:00:00.000Z",
				hasPassword: true,
				envVars: { read: true, write: false },
			}),
		).toEqual({
			destinationId: "destination-1",
			accessKey: DEMO_MASK,
			secretAccessKey: DEMO_MASK,
			bucket: "backups",
			encryptionKey: "",
			apiKey: DEMO_MASK,
			databasePassword: null,
			tokenExpiresAt: "2026-01-01T00:00:00.000Z",
			hasPassword: true,
			envVars: { read: true, write: false },
		});
	});

	it("keeps env names and masks every value, comment and multiline value", () => {
		const env = [
			"# production credentials",
			"DATABASE_URL=postgres://user:hunter2@db/app",
			"EMPTY=",
			"",
			'export TOKEN = "multi',
			'line secret"',
			"PEM='-----BEGIN PRIVATE KEY-----",
			"hunter2",
			"-----END PRIVATE KEY-----'",
			"NODE_ENV=production",
		].join("\n");

		expect(redactDemoResponse({ env, buildSecrets: "NPM_TOKEN=x" })).toEqual({
			env: [
				`# ${DEMO_MASK}`,
				`DATABASE_URL=${DEMO_MASK}`,
				"EMPTY=",
				"",
				`export TOKEN = ${DEMO_MASK}`,
				`PEM=${DEMO_MASK}`,
				`NODE_ENV=${DEMO_MASK}`,
			].join("\n"),
			buildSecrets: `NPM_TOKEN=${DEMO_MASK}`,
		});
	});

	it("keeps the shape of Docker env, commands, labels and health checks", () => {
		expect(
			redactDemoResponse({
				Env: ["PASSWORD=hunter2", "PATH=/usr/bin"],
				Cmd: ["redis-server", "--requirepass", "hunter2"],
				Labels: {
					"traefik.http.middlewares.auth.basicauth.users": "admin:$apr1$x",
				},
				healthCheckSwarm: {
					Test: ["CMD", "curl", "-H", "Authorization: Bearer hunter2"],
					Interval: 30,
				},
				previewLabels: ["preview"],
			}),
		).toEqual({
			Env: [`PASSWORD=${DEMO_MASK}`, `PATH=${DEMO_MASK}`],
			Cmd: [DEMO_MASK, DEMO_MASK, DEMO_MASK],
			Labels: {
				"traefik.http.middlewares.auth.basicauth.users": DEMO_MASK,
			},
			healthCheckSwarm: {
				Test: [DEMO_MASK, DEMO_MASK, DEMO_MASK, DEMO_MASK],
				Interval: 30,
			},
			previewLabels: ["preview"],
		});
	});

	it("keeps compose keys and masks every value and comment", () => {
		const composeFile = [
			"# admin password: hunter2",
			"services:",
			"  db:",
			"    image: postgres:16",
			"    environment:",
			"      POSTGRES_PASSWORD: hunter2 # inline note",
			"      PIN: 1234",
			"    command:",
			"      - --requirepass=hunter2",
			"    labels:",
			"      - traefik.enable=true",
			"    tty: true",
		].join("\n");

		const masked = redactDemoResponse({ composeFile }) as {
			composeFile: string;
		};

		expect(masked.composeFile).not.toMatch(/hunter2|1234|postgres|note|admin/);
		expect(parse(masked.composeFile)).toEqual({
			services: {
				db: {
					image: DEMO_MASK,
					environment: { POSTGRES_PASSWORD: DEMO_MASK, PIN: DEMO_MASK },
					command: [DEMO_MASK],
					labels: [`traefik.enable=${DEMO_MASK}`],
					tty: true,
				},
			},
		});
		expect(redactDemoResponse({ composeFile: "services: [" })).toEqual({
			composeFile: DEMO_MASK,
		});
	});

	it("masks URL credentials, query values and private keys in any field", () => {
		expect(
			redactDemoResponse({
				customGitUrl: "https://ghp_hunter2@github.com/org/repo.git",
				externalUrl: "postgres://user:hunter2@db.example.com:5432/app?ssl=1",
				homepage: "https://dokploy.com/docs",
				description: "clone https://bot:hunter2@git.example.com/repo failed",
				notes: "-----BEGIN OPENSSH PRIVATE KEY-----\nhunter2",
			}),
		).toEqual({
			customGitUrl: `https://${DEMO_MASK}@github.com/org/repo.git`,
			externalUrl: `postgres://${DEMO_MASK}:${DEMO_MASK}@db.example.com:5432/app?ssl=${DEMO_MASK}`,
			homepage: "https://dokploy.com/docs",
			description: `clone https://${DEMO_MASK}:${DEMO_MASK}@git.example.com/repo failed`,
			notes: DEMO_MASK,
		});
	});

	it("keeps JSON strings parseable and provider types readable", () => {
		const masked = redactDemoResponse({
			oidcConfig: JSON.stringify({
				clientId: "app",
				clientSecret: "hunter2",
				scopes: ["openid"],
			}),
			metadata: "not json",
			config: {
				providerType: "aws",
				region: "us-east-1",
				accessKeyId: "AKIADEMO",
				secretAccessKey: "hunter2",
			},
		}) as { oidcConfig: string; metadata: string; config: unknown };

		expect(JSON.parse(masked.oidcConfig)).toEqual({
			clientId: DEMO_MASK,
			clientSecret: DEMO_MASK,
			scopes: [DEMO_MASK],
		});
		expect(masked.metadata).toBe(DEMO_MASK);
		expect(masked.config).toEqual({
			providerType: "aws",
			region: "us-east-1",
			accessKeyId: DEMO_MASK,
			secretAccessKey: DEMO_MASK,
		});
	});

	it("masks API key material but keeps its label", () => {
		expect(
			redactDemoResponse({
				id: "key-1",
				name: "CI",
				prefix: "dkp",
				start: "dkp_ab",
				key: "hashed-key",
			}),
		).toEqual({
			id: "key-1",
			name: "CI",
			prefix: "dkp",
			start: DEMO_MASK,
			key: DEMO_MASK,
		});
	});
});
