import {
	apiCreateBackup,
	createScheduleSchema,
	createVolumeBackupSchema,
} from "@dokploy/server/db/schema";
import { isValidCron } from "@dokploy/server/db/validations/cron";
import { describe, expect, it } from "vitest";

describe("cron validation", () => {
	it.each([
		"0 0 * * *",
		"*/5 * * * *",
		"*/10 * * * * *",
		"0 0 L * *",
		"0 9 * * MON-FRI",
		"@daily",
		" 0 0 * * * ",
	])("accepts %j", (expression) => {
		expect(isValidCron(expression)).toBe(true);
	});

	it.each([
		"",
		"   ",
		"* *",
		"every night at 2",
		"60 * * * *",
		"0 25 * * *",
		"0 0 31 2 *",
		"@nope",
		"0 0 0 * * * *",
	])("rejects %j", (expression) => {
		expect(isValidCron(expression)).toBe(false);
	});

	it.each([
		["schedule", createScheduleSchema.shape.cronExpression],
		["volume backup", createVolumeBackupSchema.shape.cronExpression],
		["backup", apiCreateBackup.shape.schedule],
	])("is enforced by the %s input", (_name, schema) => {
		expect(schema.safeParse("99 99 * * *").success).toBe(false);
		expect(schema.safeParse("0 0 * * *").success).toBe(true);
	});

	it("rejects unknown timezones and allows an empty one", () => {
		const { timezone } = createScheduleSchema.shape;
		expect(timezone.safeParse("Mars/Phobos").success).toBe(false);
		for (const value of ["Asia/Kolkata", "", null, undefined]) {
			expect(timezone.safeParse(value).success).toBe(true);
		}
	});
});
