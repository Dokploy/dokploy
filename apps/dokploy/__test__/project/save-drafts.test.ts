import { describe, expect, it, vi } from "vitest";
import {
	type Draft,
	isSameValue,
	saveDrafts,
} from "~/components/dashboard/project/save-drafts";

const draft = (label: string, overrides: Partial<Draft> = {}): Draft => ({
	key: label,
	sectionId: "build",
	label,
	validate: vi.fn(async () => true),
	save: vi.fn(async () => {}),
	discard: vi.fn(),
	...overrides,
});

describe("isSameValue", () => {
	it("treats an emptied input as unset", () => {
		expect(isSameValue({ cpu: "" }, { cpu: undefined })).toBe(true);
		expect(isSameValue({ cpu: null, args: [] }, {})).toBe(true);
	});

	it("ignores key order", () => {
		expect(isSameValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
	});

	it("sees real changes, including false, 0 and list order", () => {
		expect(isSameValue({ on: false }, { on: true })).toBe(false);
		expect(isSameValue({ on: false }, {})).toBe(false);
		expect(isSameValue({ replicas: 0 }, { replicas: 1 })).toBe(false);
		expect(isSameValue(["a", "b"], ["b", "a"])).toBe(false);
		expect(isSameValue([""], [])).toBe(false);
	});
});

describe("saveDrafts", () => {
	it("saves nothing when one draft is invalid", async () => {
		const valid = draft("Resources");
		const invalid = draft("Replicas", { validate: async () => false });
		expect(await saveDrafts([valid, invalid])).toEqual({ invalid });
		expect(valid.save).not.toHaveBeenCalled();
	});

	it("keeps saving after a failure and reports it", async () => {
		const failing = draft("Build type", {
			save: async () => {
				throw new Error("Not allowed");
			},
		});
		const other = draft("Resources");
		expect(await saveDrafts([failing, other])).toEqual({
			saved: [other],
			failed: [{ draft: failing, message: "Not allowed" }],
		});
	});

	it("saves one at a time", async () => {
		let running = 0;
		let most = 0;
		const save = async () => {
			running++;
			most = Math.max(most, running);
			await new Promise((resolve) => setTimeout(resolve, 1));
			running--;
		};
		await saveDrafts([draft("a", { save }), draft("b", { save })]);
		expect(most).toBe(1);
	});
});
