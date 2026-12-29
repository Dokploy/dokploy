import { CronExpressionParser } from "cron-parser";
import { z } from "zod";

export const INVALID_CRON_MESSAGE =
	"Invalid cron expression. Use 5 or 6 fields (e.g. 0 0 * * *) or an alias like @daily";

export const isValidCron = (value: string) => {
	const expression = value.trim();
	const fields = expression.split(/\s+/).length;
	// cron-parser fills in missing fields, so "* *" or "" would be accepted.
	if (!expression.startsWith("@") && fields !== 5 && fields !== 6) {
		return false;
	}
	try {
		CronExpressionParser.parse(expression, { tz: "UTC" }).next();
		return true;
	} catch {
		return false;
	}
};

const isValidTimezone = (timezone: string) => {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: timezone || "UTC" });
		return true;
	} catch {
		return false;
	}
};

export const cronExpressionSchema = z
	.string()
	.trim()
	.refine(isValidCron, INVALID_CRON_MESSAGE);

export const timezoneSchema = z
	.string()
	.refine(isValidTimezone, "Invalid timezone");
