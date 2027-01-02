import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readTagFilter, saveTagFilter } from "@/lib/projects-tag-filter";

describe("projects tag filter", () => {
	const store = new Map<string, string>();

	beforeEach(() => {
		store.clear();
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, value: string) => store.set(key, value),
		});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("starts empty when nothing was saved", () => {
		expect(readTagFilter()).toEqual([]);
	});

	it("restores the saved tags", () => {
		saveTagFilter(["a", "b"]);
		expect(readTagFilter()).toEqual(["a", "b"]);
	});

	it("stays empty after clearing the filter", () => {
		saveTagFilter(["a"]);
		saveTagFilter([]);
		expect(readTagFilter()).toEqual([]);
	});

	it.each(["not json", "null", '{"a":1}', "[1, null]"])(
		"ignores an invalid saved value: %s",
		(value) => {
			store.set("projectsTagFilter", value);
			expect(readTagFilter()).toEqual([]);
		},
	);
});
