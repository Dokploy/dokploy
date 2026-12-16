import {
	layerEnvironmentVariables,
	mergeEnvLayers,
	prepareEnvironmentVariables,
} from "@dokploy/server/index";
import { describe, expect, it } from "vitest";

const backend = `
DATABASE_URL=\${{environment.DATABASE_URL}}
REDIS_URL=redis://acme-redis:6379
SENTRY_DSN=https://a1b2@sentry.io/12
`;
const observability = `
SENTRY_DSN=https://c3d4@sentry.io/34
LOG_LEVEL=info
`;
const environmentEnv = "DATABASE_URL=postgres://db:5432/acme";

describe("prepareEnvironmentVariables with shared env groups", () => {
	it("keeps the old output when no group is linked", () => {
		const serviceEnv = "PORT=3000\nNODE_ENV=production";

		expect(prepareEnvironmentVariables(serviceEnv, null, null, [])).toEqual(
			prepareEnvironmentVariables(serviceEnv),
		);
	});

	it("injects every key of a linked group", () => {
		const resolved = prepareEnvironmentVariables("PORT=3000", null, null, [
			"REDIS_URL=redis://acme-redis:6379",
		]);

		expect(resolved).toEqual([
			"REDIS_URL=redis://acme-redis:6379",
			"PORT=3000",
		]);
	});

	it("lets a later group override an earlier group", () => {
		const resolved = prepareEnvironmentVariables("", null, environmentEnv, [
			backend,
			observability,
		]);

		expect(resolved).toContain("SENTRY_DSN=https://c3d4@sentry.io/34");
		expect(resolved).not.toContain("SENTRY_DSN=https://a1b2@sentry.io/12");
	});

	it("lets the service override every group", () => {
		const resolved = prepareEnvironmentVariables(
			"LOG_LEVEL=debug",
			null,
			environmentEnv,
			[backend, observability],
		);

		expect(resolved).toContain("LOG_LEVEL=debug");
		expect(resolved).not.toContain("LOG_LEVEL=info");
	});

	it("resolves project and environment references inside a group", () => {
		const resolved = prepareEnvironmentVariables(
			"",
			"APP_NAME=acme",
			environmentEnv,
			[
				"DATABASE_URL=${{environment.DATABASE_URL}}\nNAME=${{project.APP_NAME}}",
			],
		);

		expect(resolved).toEqual([
			"DATABASE_URL=postgres://db:5432/acme",
			"NAME=acme",
		]);
	});

	it("lets a service value reference a group key", () => {
		const resolved = prepareEnvironmentVariables(
			"CACHE_URL=${{REDIS_URL}}/0",
			null,
			null,
			["REDIS_URL=redis://acme-redis:6379"],
		);

		expect(resolved).toContain("CACHE_URL=redis://acme-redis:6379/0");
	});

	it("keeps the first position of a key that a later layer overrides", () => {
		const resolved = prepareEnvironmentVariables("A=3", null, null, [
			"A=1\nB=2",
		]);

		expect(resolved).toEqual(["A=3", "B=2"]);
	});

	it("refuses a group with an unresolved vault reference", () => {
		expect(() =>
			prepareEnvironmentVariables("", null, null, [
				"KEY=${{vault.doppler.STRIPE_KEY}}",
			]),
		).toThrow("Unresolved vault reference");
	});

	it("reports a missing environment reference inside a group", () => {
		expect(() =>
			prepareEnvironmentVariables("", null, null, [
				"DATABASE_URL=${{environment.DATABASE_URL}}",
			]),
		).toThrow("Invalid environment variable: environment.DATABASE_URL");
	});
});

describe("mergeEnvLayers", () => {
	it("merges layers in order with the last layer winning", () => {
		expect(mergeEnvLayers(["A=1\nB=1", null, "B=2", undefined])).toEqual({
			A: "1",
			B: "2",
		});
	});
});

describe("layerEnvironmentVariables", () => {
	it("tracks the source and the overridden values of each key", () => {
		const rows = layerEnvironmentVariables([
			{ source: "backend", env: backend },
			{ source: "observability", env: observability },
			{ source: "app", env: "LOG_LEVEL=debug\nPORT=3000" },
		]);

		expect(rows.map((row) => row.key)).toEqual([
			"DATABASE_URL",
			"REDIS_URL",
			"SENTRY_DSN",
			"LOG_LEVEL",
			"PORT",
		]);
		expect(rows.find((row) => row.key === "SENTRY_DSN")).toEqual({
			key: "SENTRY_DSN",
			value: "https://c3d4@sentry.io/34",
			source: "observability",
			overridden: [{ value: "https://a1b2@sentry.io/12", source: "backend" }],
		});
		expect(rows.find((row) => row.key === "LOG_LEVEL")).toEqual({
			key: "LOG_LEVEL",
			value: "debug",
			source: "app",
			overridden: [{ value: "info", source: "observability" }],
		});
	});

	it("lists every overridden value, newest first", () => {
		const [row] = layerEnvironmentVariables([
			{ source: "a", env: "KEY=1" },
			{ source: "b", env: "KEY=2" },
			{ source: "c", env: "KEY=3" },
		]);

		expect(row?.overridden).toEqual([
			{ value: "2", source: "b" },
			{ value: "1", source: "a" },
		]);
	});
});
