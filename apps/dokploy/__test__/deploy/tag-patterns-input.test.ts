import { describe, expect, it } from "vitest";
import { splitTagPatterns } from "~/components/shared/tag-patterns-input";

describe("splitTagPatterns", () => {
	it.each([
		["go-*, v1.*", ["go-*", "v1.*"]],
		["go-*, node-[0-9]*", ["go-*", "node-[0-9]*"]],
		["{go,web}-*, v1.*", ["{go,web}-*", "v1.*"]],
		["v1.*, {a,{b,c},d}-*, @(x,y)", ["v1.*", "{a,{b,c},d}-*", "@(x,y)"]],
		["{go,web", ["{go,web"]],
		["go}-*, v1.*", ["go}-*", "v1.*"]],
		[" , go-*,, ", ["go-*"]],
		["", []],
	])("splits %j", (text, expected) => {
		expect(splitTagPatterns(text)).toEqual(expected);
	});
});
