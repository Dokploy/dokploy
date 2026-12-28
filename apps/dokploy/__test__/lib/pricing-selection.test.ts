import { describe, expect, it } from "vitest";
import {
	parsePricingSelection,
	toPricingQuery,
	validatePricingSearch,
} from "@/lib/pricing-selection";

describe("parsePricingSelection", () => {
	it("reads every cloud size", () => {
		for (const size of ["hobby", "starter", "pro", "business"]) {
			expect(parsePricingSelection({ plan: `cloud-${size}` })).toEqual({
				choice: "cloud",
				size,
			});
		}
	});

	it("reads connect tiers with their interval", () => {
		expect(parsePricingSelection({ plan: "connect-startup" })).toEqual({
			choice: "connect",
			tier: "startup",
			isAnnual: false,
		});
		expect(
			parsePricingSelection({ plan: "connect-hobby", interval: "year" }),
		).toEqual({ choice: "connect", tier: "hobby", isAnnual: true });
	});

	it("rejects anything outside the known plans", () => {
		for (const plan of [
			undefined,
			42,
			"",
			"cloud",
			"cloud-",
			"cloud-startup",
			"connect-pro",
			"cloud-pro-x",
			"enterprise-pro",
			"https://evil.example",
		]) {
			expect(parsePricingSelection({ plan })).toBeNull();
		}
	});
});

describe("validatePricingSearch", () => {
	it("drops the interval for cloud and unknown values", () => {
		expect(
			validatePricingSearch({ plan: "cloud-pro", interval: "year" }),
		).toEqual({ plan: "cloud-pro" });
		expect(
			validatePricingSearch({ plan: "connect-hobby", interval: "week" }),
		).toEqual({ plan: "connect-hobby" });
		expect(validatePricingSearch({ plan: "nope", interval: "year" })).toEqual(
			{},
		);
	});
});

describe("toPricingQuery", () => {
	it("round-trips through parsePricingSelection", () => {
		const selection = {
			choice: "connect",
			tier: "startup",
			isAnnual: true,
		} as const;
		const query = toPricingQuery(selection);
		expect(query).toBe("plan=connect-startup&interval=year");
		expect(
			parsePricingSelection(Object.fromEntries(new URLSearchParams(query))),
		).toEqual(selection);
	});
});
