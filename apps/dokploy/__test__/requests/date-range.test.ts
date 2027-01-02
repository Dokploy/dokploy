import {
	parseRawConfig,
	processLogs,
} from "@dokploy/server/utils/access-log/utils";
import { describe, expect, it } from "vitest";
import { normalizeRequestDateRange } from "~/components/dashboard/requests/date-range";

function makeLogLine(startUtc: string, status = 200) {
	return JSON.stringify({
		ClientHost: "127.0.0.1",
		DownstreamStatus: status,
		Duration: 1_000_000,
		RequestMethod: "GET",
		RequestPath: "/api/health",
		ServiceName: "web@docker",
		StartUTC: startUtc,
	});
}

describe("normalizeRequestDateRange", () => {
	it("includes requests across the entire last day of a selected range", () => {
		const june14 = new Date(2026, 5, 14, 0, 0, 0, 0);
		const june15 = new Date(2026, 5, 15, 0, 0, 0, 0);

		const normalized = normalizeRequestDateRange({
			from: june14,
			to: june15,
		});

		const logs = [
			makeLogLine(new Date(2026, 5, 15, 0, 0, 0, 0).toISOString()),
			makeLogLine(new Date(2026, 5, 15, 9, 30, 0, 0).toISOString()),
			makeLogLine(new Date(2026, 5, 15, 23, 59, 59, 0).toISOString()),
			makeLogLine(new Date(2026, 5, 16, 0, 0, 1, 0).toISOString()),
		].join("\n");

		const rangeArg = {
			start: normalized.from?.toISOString(),
			end: normalized.to?.toISOString(),
		};

		const parsed = parseRawConfig(
			logs,
			{ pageIndex: 0, pageSize: 20 },
			undefined,
			undefined,
			undefined,
			rangeArg,
		);
		expect(parsed.totalCount).toBe(3);

		const hourly = processLogs(logs, rangeArg);
		const totalHourly = hourly.reduce((acc, item) => acc + item.count, 0);
		expect(totalHourly).toBe(3);
	});

	it("includes all requests when a single day is selected", () => {
		const june15 = new Date(2026, 5, 15, 0, 0, 0, 0);
		const normalized = normalizeRequestDateRange({
			from: june15,
			to: june15,
		});

		const logs = [
			makeLogLine(new Date(2026, 5, 15, 8, 15, 0, 0).toISOString()),
			makeLogLine(new Date(2026, 5, 15, 18, 45, 0, 0).toISOString()),
		].join("\n");

		const rangeArg = {
			start: normalized.from?.toISOString(),
			end: normalized.to?.toISOString(),
		};

		expect(
			parseRawConfig(logs, undefined, undefined, undefined, undefined, rangeArg)
				.totalCount,
		).toBe(2);
		expect(
			processLogs(logs, rangeArg).reduce((acc, item) => acc + item.count, 0),
		).toBe(2);
	});

	it("leaves to undefined when only from is selected", () => {
		const june15 = new Date(2026, 5, 15, 0, 0, 0, 0);
		const normalized = normalizeRequestDateRange({
			from: june15,
			to: undefined,
		});
		expect(normalized.from).toBe(june15);
		expect(normalized.to).toBeUndefined();
	});
});
