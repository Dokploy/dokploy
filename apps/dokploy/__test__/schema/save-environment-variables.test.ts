import { apiSaveEnvironmentVariables } from "@dokploy/server/db/schema/application";
import { describe, expect, it } from "vitest";

describe("apiSaveEnvironmentVariables", () => {
	it("accepts a full payload (backward compatibility)", () => {
		const result = apiSaveEnvironmentVariables.safeParse({
			applicationId: "app-id",
			env: "A=1",
			buildArgs: "B=2",
			buildSecrets: "C=3",
			createEnvFile: true,
		});

		expect(result.success).toBe(true);
	});

	it("accepts a partial payload with only one field", () => {
		const result = apiSaveEnvironmentVariables.safeParse({
			applicationId: "app-id",
			buildArgs: "ARG_THREE=3",
		});

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.env).toBeUndefined();
			expect(result.data.createEnvFile).toBeUndefined();
		}
	});

	it("accepts a partial payload with no environment fields", () => {
		const result = apiSaveEnvironmentVariables.safeParse({
			applicationId: "app-id",
		});

		expect(result.success).toBe(true);
	});

	it("still requires applicationId", () => {
		const result = apiSaveEnvironmentVariables.safeParse({
			env: "A=1",
		});

		expect(result.success).toBe(false);
	});
});
