import { prepareEnvironmentVariables } from "@dokploy/server/index";
import { encryptValue } from "@dokploy/server/lib/encryption";
import { getCreateEnvFileCommand } from "@dokploy/server/utils/builders/compose";
import { describe, expect, it } from "vitest";

const projectEnv = `
ENVIRONMENT=staging
DATABASE_URL=postgres://postgres:postgres@localhost:5432/project_db
PORT=3000
`;
const serviceEnv = `
ENVIRONMENT=\${{project.ENVIRONMENT}}
DATABASE_URL=\${{project.DATABASE_URL}}
SERVICE_PORT=4000
`;

describe("prepareEnvironmentVariables", () => {
	it("resolves project variables correctly", () => {
		const resolved = prepareEnvironmentVariables(serviceEnv, projectEnv);

		expect(resolved).toEqual([
			"ENVIRONMENT=staging",
			"DATABASE_URL=postgres://postgres:postgres@localhost:5432/project_db",
			"SERVICE_PORT=4000",
		]);
	});

	it("handles undefined project variables", () => {
		const incompleteProjectEnv = `
		NODE_ENV=production
		`;

		const invalidServiceEnv = `
		UNDEFINED_VAR=\${{project.UNDEFINED_VAR}}
		`;

		expect(
			() =>
				prepareEnvironmentVariables(invalidServiceEnv, incompleteProjectEnv), // Cambiado el orden
		).toThrow("Invalid project environment variable: project.UNDEFINED_VAR");
	});
	it("allows service-specific variables to override project variables", () => {
		const serviceSpecificEnv = `
		ENVIRONMENT=production
		DATABASE_URL=\${{project.DATABASE_URL}}
		`;

		const resolved = prepareEnvironmentVariables(
			serviceSpecificEnv,
			projectEnv,
		);

		expect(resolved).toEqual([
			"ENVIRONMENT=production", // Overrides project variable
			"DATABASE_URL=postgres://postgres:postgres@localhost:5432/project_db",
		]);
	});

	it("resolves complex references for dynamic endpoints", () => {
		const projectEnv = `
BASE_URL=https://api.example.com
API_VERSION=v1
PORT=8000
`;
		const serviceEnv = `
API_ENDPOINT=\${{project.BASE_URL}}/\${{project.API_VERSION}}/endpoint
SERVICE_PORT=9000
`;
		const resolved = prepareEnvironmentVariables(serviceEnv, projectEnv);

		expect(resolved).toEqual([
			"API_ENDPOINT=https://api.example.com/v1/endpoint",
			"SERVICE_PORT=9000",
		]);
	});

	it("handles missing project variables gracefully", () => {
		const projectEnv = `
PORT=8080
`;
		const serviceEnv = `
MISSING_VAR=\${{project.MISSING_KEY}}
SERVICE_PORT=3000
`;

		expect(() => prepareEnvironmentVariables(serviceEnv, projectEnv)).toThrow(
			"Invalid project environment variable: project.MISSING_KEY",
		);
	});

	it("overrides project variables with service-specific values", () => {
		const projectEnv = `
ENVIRONMENT=staging
DATABASE_URL=postgres://project:project@localhost:5432/project_db
`;
		const serviceEnv = `
ENVIRONMENT=\${{project.ENVIRONMENT}}
DATABASE_URL=postgres://service:service@localhost:5432/service_db
SERVICE_NAME=my-service
`;
		const resolved = prepareEnvironmentVariables(serviceEnv, projectEnv);

		expect(resolved).toEqual([
			"ENVIRONMENT=staging",
			"DATABASE_URL=postgres://service:service@localhost:5432/service_db",
			"SERVICE_NAME=my-service",
		]);
	});

	it("handles project variables with normal and unusual characters", () => {
		const projectEnv = `
ENVIRONMENT=PRODUCTION
`;

		// Needs to be in quotes
		const serviceEnv = `
NODE_ENV=\${{project.ENVIRONMENT}}
SPECIAL_VAR="$^@$^@#$^@!#$@#$-\${{project.ENVIRONMENT}}"
`;

		const resolved = prepareEnvironmentVariables(serviceEnv, projectEnv);

		expect(resolved).toEqual([
			"NODE_ENV=PRODUCTION",
			"SPECIAL_VAR=$^@$^@#$^@!#$@#$-PRODUCTION",
		]);
	});

	it("handles complex cases with multiple references, special characters, and spaces", () => {
		const projectEnv = `
ENVIRONMENT=STAGING
APP_NAME=MyApp
`;

		const serviceEnv = `
NODE_ENV=\${{project.ENVIRONMENT}}
COMPLEX_VAR="Prefix-$#^!@-\${{project.ENVIRONMENT}}--\${{project.APP_NAME}} Suffix "
`;
		const resolved = prepareEnvironmentVariables(serviceEnv, projectEnv);

		expect(resolved).toEqual([
			"NODE_ENV=STAGING",
			"COMPLEX_VAR=Prefix-$#^!@-STAGING--MyApp Suffix ",
		]);
	});

	it("handles references enclosed in single quotes", () => {
		const projectEnv = `
	ENVIRONMENT=STAGING
	APP_NAME=MyApp
	`;

		const serviceEnv = `
	NODE_ENV='\${{project.ENVIRONMENT}}'
	COMPLEX_VAR='Prefix-$#^!@-\${{project.ENVIRONMENT}}--\${{project.APP_NAME}} Suffix'
	`;
		const resolved = prepareEnvironmentVariables(serviceEnv, projectEnv);

		expect(resolved).toEqual([
			"NODE_ENV=STAGING",
			"COMPLEX_VAR=Prefix-$#^!@-STAGING--MyApp Suffix",
		]);
	});

	it("handles double and single quotes combined", () => {
		const projectEnv = `
ENVIRONMENT=PRODUCTION
APP_NAME=MyApp
`;
		const serviceEnv = `
NODE_ENV="'\${{project.ENVIRONMENT}}'"
COMPLEX_VAR="'Prefix \"DoubleQuoted\" and \${{project.APP_NAME}}'"
`;
		const resolved = prepareEnvironmentVariables(serviceEnv, projectEnv);

		expect(resolved).toEqual([
			"NODE_ENV='PRODUCTION'",
			"COMPLEX_VAR='Prefix \"DoubleQuoted\" and MyApp'",
		]);
	});
});

describe("prepareEnvironmentVariables (self references)", () => {
	it("resolves self references correctly", () => {
		const serviceEnv = `
ENVIRONMENT=staging
DATABASE_URL=postgres://postgres:postgres@localhost:5432/project_db
SELF_REF=\${{ENVIRONMENT}}
`;

		const resolved = prepareEnvironmentVariables(serviceEnv, "");

		expect(resolved).toEqual([
			"ENVIRONMENT=staging",
			"DATABASE_URL=postgres://postgres:postgres@localhost:5432/project_db",
			"SELF_REF=staging",
		]);
	});

	it("throws on undefined self references", () => {
		const serviceEnv = `
MISSING_VAR=\${{UNDEFINED_VAR}}
`;

		expect(() => prepareEnvironmentVariables(serviceEnv, "")).toThrow(
			"Invalid service environment variable: UNDEFINED_VAR",
		);
	});

	it("allows overriding and still resolving from self", () => {
		const serviceEnv = `
ENVIRONMENT=production
OVERRIDE_ENV=\${{ENVIRONMENT}}
`;

		const resolved = prepareEnvironmentVariables(serviceEnv, "");

		expect(resolved).toEqual([
			"ENVIRONMENT=production",
			"OVERRIDE_ENV=production",
		]);
	});

	it("resolves multiple self references inside one value", () => {
		const serviceEnv = `
ENVIRONMENT=staging
APP_NAME=MyApp
COMPLEX=\${{APP_NAME}}-\${{ENVIRONMENT}}-\${{APP_NAME}}
`;

		const resolved = prepareEnvironmentVariables(serviceEnv, "");

		expect(resolved).toEqual([
			"ENVIRONMENT=staging",
			"APP_NAME=MyApp",
			"COMPLEX=MyApp-staging-MyApp",
		]);
	});

	it("handles quotes with self references", () => {
		const serviceEnv = `
ENVIRONMENT=production
QUOTED="'\${{ENVIRONMENT}}'"
MIXED="\"Double \${{ENVIRONMENT}}\""
`;

		const resolved = prepareEnvironmentVariables(serviceEnv, "");

		expect(resolved).toEqual([
			"ENVIRONMENT=production",
			"QUOTED='production'",
			'MIXED="Double production"',
		]);
	});

	it("resolves references inside a referenced variable", () => {
		const serviceEnv = `
DB_HOST=\${{project.DB_HOST}}
DB_NAME=\${{environment.DB_NAME}}
DB_ADDRESS=\${{DB_HOST}}:5432
DATABASE_URL=postgres://\${{DB_ADDRESS}}/\${{DB_NAME}}
`;

		const resolved = prepareEnvironmentVariables(
			serviceEnv,
			"DB_HOST=db.internal",
			"DB_NAME=staging",
		);

		expect(resolved).toEqual([
			"DB_HOST=db.internal",
			"DB_NAME=staging",
			"DB_ADDRESS=db.internal:5432",
			"DATABASE_URL=postgres://db.internal:5432/staging",
		]);
	});

	it("does not loop on circular self references", () => {
		const serviceEnv = `
LOOP=\${{LOOP}}
FIRST=\${{SECOND}}
SECOND=\${{FIRST}}
`;

		expect(prepareEnvironmentVariables(serviceEnv, "")).toEqual([
			"LOOP=${{LOOP}}",
			"FIRST=${{FIRST}}",
			"SECOND=${{FIRST}}",
		]);
	});

	it("resolves a variable once, however often it is referenced", () => {
		const levels = Array.from(
			{ length: 40 },
			(_, i) => `V${i + 1}=\${{V${i}}}\${{V${i}}}`,
		);

		const resolved = prepareEnvironmentVariables(
			["V0=", ...levels].join("\n"),
			"",
		);

		expect(resolved).toHaveLength(41);
		expect(resolved.at(-1)).toBe("V40=");
	});
});

describe("prepareEnvironmentVariables with undecryptable values", () => {
	it.each([
		["service", encryptValue("KEY=value"), "", ""],
		["project", "KEY=value", encryptValue("SHARED=1"), ""],
		["environment", "KEY=value", "", encryptValue("SHARED=1")],
	])(
		"throws when the %s env is still encrypted",
		(_, service, project, environment) => {
			expect(() =>
				prepareEnvironmentVariables(service, project, environment),
			).toThrow(/could not be decrypted/);
		},
	);

	it("throws when generated lines come before the encrypted value", () => {
		expect(() =>
			prepareEnvironmentVariables(
				`APP_NAME=web\nCOMPOSE_PROJECT_NAME=web\n${encryptValue("KEY=value")}`,
			),
		).toThrow(/could not be decrypted/);
	});

	it("fails the compose .env file for an undecryptable service env", () => {
		const compose = {
			appName: "web-abc",
			composePath: "./docker-compose.yml",
			composeType: "docker-compose",
			serverId: null,
			randomize: false,
			env: encryptValue("KEY=value"),
			environment: { env: "SHARED=1", project: { env: "PROJECT=1" } },
		} as unknown as Parameters<typeof getCreateEnvFileCommand>[0];

		expect(() => getCreateEnvFileCommand(compose)).toThrow(
			/could not be decrypted/,
		);
	});
});
