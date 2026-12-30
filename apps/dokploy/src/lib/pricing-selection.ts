const STORAGE_KEY = "dokploy:pricing-selection";

const CLOUD_SIZES = ["hobby", "starter", "pro", "business"] as const;
const CONNECT_TIERS = ["hobby", "startup"] as const;

export type PricingSelection =
	| { choice: "cloud"; size: (typeof CLOUD_SIZES)[number] }
	| {
			choice: "connect";
			tier: (typeof CONNECT_TIERS)[number];
			isAnnual: boolean;
	  };

export interface PricingSearch {
	plan?: string;
	interval?: string;
}

const includes = <T extends string>(list: readonly T[], value: string) =>
	(list as readonly string[]).includes(value) ? (value as T) : null;

export const parsePricingSelection = (
	search: Record<string, unknown>,
): PricingSelection | null => {
	if (typeof search.plan !== "string") return null;
	const [, choice, id = ""] =
		search.plan.match(/^(cloud|connect)-(\w+)$/) ?? [];
	if (choice === "cloud") {
		const size = includes(CLOUD_SIZES, id);
		return size ? { choice, size } : null;
	}
	if (choice === "connect") {
		const tier = includes(CONNECT_TIERS, id);
		return tier ? { choice, tier, isAnnual: search.interval === "year" } : null;
	}
	return null;
};

export const toPricingSearch = (
	selection: PricingSelection,
): { plan: string; interval?: "year" } =>
	selection.choice === "cloud"
		? { plan: `cloud-${selection.size}` }
		: {
				plan: `connect-${selection.tier}`,
				...(selection.isAnnual && { interval: "year" as const }),
			};

export const toPricingQuery = (selection: PricingSelection) => {
	const { plan, interval } = toPricingSearch(selection);
	return new URLSearchParams(
		interval ? { plan, interval } : { plan },
	).toString();
};

export const validatePricingSearch = (
	search: Record<string, unknown>,
): PricingSearch => {
	const selection = parsePricingSelection(search);
	return selection ? toPricingSearch(selection) : {};
};

// Safari private mode and blocked storage throw on access.
export const savePricingSelection = (selection: PricingSelection) => {
	try {
		localStorage.setItem(
			STORAGE_KEY,
			JSON.stringify(toPricingSearch(selection)),
		);
	} catch {}
};

export const readPricingSelection = (): PricingSelection | null => {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		return raw ? parsePricingSelection(JSON.parse(raw)) : null;
	} catch {
		return null;
	}
};

export const clearPricingSelection = () => {
	try {
		localStorage.removeItem(STORAGE_KEY);
	} catch {}
};
