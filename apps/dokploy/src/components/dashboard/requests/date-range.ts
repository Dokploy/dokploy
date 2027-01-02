import { endOfDay } from "date-fns";

export interface RequestDateRange {
	from: Date | undefined;
	to: Date | undefined;
}

export function normalizeRequestDateRange(
	range?: Partial<RequestDateRange>,
): RequestDateRange {
	return {
		from: range?.from,
		to: range?.to ? endOfDay(range.to) : undefined,
	};
}
