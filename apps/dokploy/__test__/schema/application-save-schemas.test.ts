import {
	apiSaveBuildType,
	apiSaveEnvironmentVariables,
} from "@dokploy/server/db/schema";
import { describe, expect, it } from "vitest";

describe("apiSaveBuildType (#4724)", () => {
	it("accepts only applicationId and buildType and nulls the rest", () => {
		const result = apiSaveBuildType.parse({
			applicationId: "a",
			buildType: "dockerfile",
		});

		expect(result).toMatchObject({
			applicationId: "a",
			buildType: "dockerfile",
			dockerfile: null,
			dockerContextPath: null,
			dockerBuildStage: null,
			herokuVersion: null,
			railpackVersion: null,
		});
	});

	it("rejects a missing buildType", () => {
		expect(apiSaveBuildType.safeParse({ applicationId: "a" }).success).toBe(
			false,
		);
	});

	it("rejects a missing applicationId", () => {
		expect(
			apiSaveBuildType.safeParse({ buildType: "dockerfile" }).success,
		).toBe(false);
	});

	it("keeps a full payload unchanged", () => {
		const payload = {
			applicationId: "a",
			buildType: "railpack" as const,
			dockerfile: "Dockerfile",
			dockerContextPath: "ctx",
			dockerBuildStage: "prod",
			herokuVersion: "24",
			railpackVersion: "0.15.4",
			publishDirectory: "dist",
			isStaticSpa: true,
		};
		expect(apiSaveBuildType.parse(payload)).toEqual(payload);
	});

	it("keeps validation of the version and stage fields", () => {
		expect(
			apiSaveBuildType.safeParse({
				applicationId: "a",
				buildType: "railpack",
				railpackVersion: "1.0; rm -rf /",
			}).success,
		).toBe(false);
		expect(
			apiSaveBuildType.safeParse({
				applicationId: "a",
				buildType: "dockerfile",
				dockerBuildStage: "a b;c",
			}).success,
		).toBe(false);
	});
});

describe("apiSaveEnvironmentVariables (#4724)", () => {
	it("accepts applicationId and env only, leaving the rest undefined", () => {
		const result = apiSaveEnvironmentVariables.parse({
			applicationId: "a",
			env: "FOO=1",
		});

		expect(result.env).toBe("FOO=1");
		expect(result.buildArgs).toBeUndefined();
		expect(result.buildSecrets).toBeUndefined();
		expect(result.createEnvFile).toBeUndefined();
		expect("buildArgs" in result).toBe(false);
	});

	it("rejects a missing env", () => {
		expect(
			apiSaveEnvironmentVariables.safeParse({ applicationId: "a" }).success,
		).toBe(false);
	});

	it("rejects a missing applicationId", () => {
		expect(
			apiSaveEnvironmentVariables.safeParse({ env: "FOO=1" }).success,
		).toBe(false);
	});
});
