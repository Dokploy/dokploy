import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Path, PathValue, UseFormReturn } from "react-hook-form";
import { describe, expect, test } from "vitest";
import { ProviderFormFooter } from "@/components/shared/provider-form-footer";
import {
	pickDefaultBranch,
	pickDefaultProviderId,
	resetFormAfterSave,
} from "@/lib/provider-form";

interface MockProvider {
	id: string;
	gitProvider?: {
		createdAt?: string | null;
	} | null;
}

describe("pickDefaultProviderId", () => {
	const getId = (provider: MockProvider) => provider.id;

	test("returns undefined when providers are missing or empty", () => {
		expect(pickDefaultProviderId(undefined, getId)).toBeUndefined();
		expect(pickDefaultProviderId([], getId)).toBeUndefined();
	});

	test("auto-selects the sole configured provider even without timestamps", () => {
		const providers: MockProvider[] = [{ id: "gh-only" }];
		expect(pickDefaultProviderId(providers, getId)).toBe("gh-only");
	});

	test("selects the most recently created provider when multiple exist", () => {
		const providers: MockProvider[] = [
			{ id: "older", gitProvider: { createdAt: "2025-01-10T10:00:00.000Z" } },
			{ id: "newest", gitProvider: { createdAt: "2026-03-01T12:30:00.000Z" } },
			{ id: "middle", gitProvider: { createdAt: "2025-09-15T08:00:00.000Z" } },
		];
		expect(pickDefaultProviderId(providers, getId)).toBe("newest");
	});

	test("ignores missing or invalid timestamps when another provider has a valid date", () => {
		const providers: MockProvider[] = [
			{ id: "missing", gitProvider: null },
			{ id: "invalid", gitProvider: { createdAt: "not-a-date" } },
			{ id: "valid", gitProvider: { createdAt: "2025-05-01T00:00:00.000Z" } },
		];
		expect(pickDefaultProviderId(providers, getId)).toBe("valid");
	});

	test("falls back to the first provider when no timestamps are parseable", () => {
		const providers: MockProvider[] = [
			{ id: "first", gitProvider: { createdAt: null } },
			{ id: "second", gitProvider: { createdAt: "invalid" } },
		];
		expect(pickDefaultProviderId(providers, getId)).toBe("first");
	});
});

describe("pickDefaultBranch", () => {
	test("returns undefined when branches are missing or empty", () => {
		expect(pickDefaultBranch(undefined, "main")).toBeUndefined();
		expect(pickDefaultBranch([], "main")).toBeUndefined();
	});

	test("auto-selects the sole branch even when no default branch is given", () => {
		expect(pickDefaultBranch([{ name: "develop" }], null)).toBe("develop");
		expect(pickDefaultBranch([{ name: "trunk" }], "main")).toBe("trunk");
	});

	test("selects the preferred default branch when multiple branches exist", () => {
		const branches = [
			{ name: "develop" },
			{ name: "main" },
			{ name: "staging" },
		];
		expect(pickDefaultBranch(branches, "main")).toBe("main");
	});

	test("returns undefined when multiple branches exist and default branch is absent or unmatched", () => {
		const branches = [{ name: "develop" }, { name: "staging" }];
		expect(pickDefaultBranch(branches, null)).toBeUndefined();
		expect(pickDefaultBranch(branches, "main")).toBeUndefined();
	});
});

describe("ProviderFormFooter", () => {
	test("renders unsaved changes status only when the form is dirty", () => {
		const cleanHtml = renderToStaticMarkup(
			createElement(ProviderFormFooter, { isDirty: false }),
		);
		expect(cleanHtml).not.toContain("You have unsaved changes");
		expect(cleanHtml).toContain("Save");

		const dirtyHtml = renderToStaticMarkup(
			createElement(ProviderFormFooter, {
				isDirty: true,
				submitLabel: "Deploy",
			}),
		);
		expect(dirtyHtml).toContain('role="status"');
		expect(dirtyHtml).toContain("You have unsaved changes");
		expect(dirtyHtml).toContain("Deploy");
	});
});

interface MockFormValues {
	branch: string;
	buildPath: string;
	watchPaths?: string[];
	repository?: {
		owner: string;
		repo: string;
	};
}

type MockProviderForm = Pick<
	UseFormReturn<MockFormValues>,
	"getValues" | "reset" | "setValue"
> & {
	getState: () => {
		defaultValues: MockFormValues;
		values: MockFormValues;
		dirtyFields: string[];
		touchedFields: string[];
		isDirty: boolean;
	};
};

const createMockForm = (initialValues: MockFormValues): MockProviderForm => {
	let defaultValues = structuredClone(initialValues);
	let values = structuredClone(initialValues);
	const dirtyFields = new Set<string>();
	const touchedFields = new Set<string>();

	const getValues = (() =>
		values) as UseFormReturn<MockFormValues>["getValues"];
	const reset = ((nextValues?: MockFormValues) => {
		defaultValues = structuredClone(nextValues ?? defaultValues);
		values = structuredClone(defaultValues);
		dirtyFields.clear();
		touchedFields.clear();
	}) as UseFormReturn<MockFormValues>["reset"];

	return {
		getValues,
		reset,
		setValue: (
			name: Path<MockFormValues>,
			value: PathValue<MockFormValues, Path<MockFormValues>>,
			options?: { shouldDirty?: boolean; shouldTouch?: boolean },
		) => {
			values = { ...values, [name]: value };
			if (options?.shouldDirty) {
				dirtyFields.add(String(name));
			}
			if (options?.shouldTouch) {
				touchedFields.add(String(name));
			}
		},
		getState: () => ({
			defaultValues,
			values,
			dirtyFields: [...dirtyFields],
			touchedFields: [...touchedFields],
			isDirty: dirtyFields.size > 0,
		}),
	};
};

describe("resetFormAfterSave", () => {
	test("clears dirty state when no edits occurred while saving", () => {
		const submitted: MockFormValues = {
			branch: "main",
			buildPath: "/apps/web",
			watchPaths: ["apps/web/**"],
			repository: { owner: "acme", repo: "web" },
		};
		const form = createMockForm(submitted);

		const hasNewerEdits = resetFormAfterSave(form, submitted);
		const state = form.getState();

		expect(hasNewerEdits).toBe(false);
		expect(state.isDirty).toBe(false);
		expect(state.defaultValues).toEqual(submitted);
		expect(state.values).toEqual(submitted);
	});

	test("preserves primitive, array, and nested edits made during an in-flight save", () => {
		const submitted: MockFormValues = {
			branch: "main",
			buildPath: "/",
			watchPaths: ["src/**"],
			repository: { owner: "acme", repo: "app" },
		};
		const form = createMockForm(submitted);

		// Simulate the user typing newer changes before mutateAsync resolves.
		form.setValue("branch", "release/v2", { shouldDirty: true });
		form.setValue("watchPaths", ["src/**", "packages/**"], {
			shouldDirty: true,
		});
		form.setValue(
			"repository",
			{ owner: "acme", repo: "app-next" },
			{ shouldDirty: true },
		);

		const hasNewerEdits = resetFormAfterSave(form, submitted);
		const state = form.getState();

		expect(hasNewerEdits).toBe(true);
		expect(state.isDirty).toBe(true);
		expect(state.defaultValues).toEqual(submitted);
		expect(state.values).toEqual({
			branch: "release/v2",
			buildPath: "/",
			watchPaths: ["src/**", "packages/**"],
			repository: { owner: "acme", repo: "app-next" },
		});
		expect(state.dirtyFields.sort()).toEqual([
			"branch",
			"repository",
			"watchPaths",
		]);
	});
});
