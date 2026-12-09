import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	createFormControl,
	type Path,
	type PathValue,
	type UseFormReturn,
} from "react-hook-form";
import { describe, expect, test } from "vitest";
import { ProviderFormFooter } from "@/components/shared/provider-form-footer";
import {
	pickDefaultBranch,
	pickDefaultProviderId,
	resetFormAfterSave,
	setAutoSelectedField,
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

interface AutoSelectTestValues {
	githubId: string;
	branch: string;
	buildPath: string;
	repository: {
		owner: string;
		repo: string;
	};
}

describe("setAutoSelectedField (React Hook Form undo regression)", () => {
	test("clears isDirty when undoing an edit after account and branch auto-select", () => {
		const initialValues: AutoSelectTestValues = {
			githubId: "",
			branch: "",
			buildPath: "/",
			repository: { owner: "", repo: "" },
		};
		const form = createFormControl<AutoSelectTestValues>({
			defaultValues: initialValues,
		});
		let isDirty = false;
		const unsubscribe = form.subscribe({
			formState: { isDirty: true, dirtyFields: true },
			callback: (state) => {
				if (state.isDirty !== undefined) {
					isDirty = state.isDirty;
				}
			},
		});

		try {
			// Simulate async load reset followed immediately in the same commit
			// by provider account auto-selection.
			form.reset({
				githubId: "",
				branch: "",
				buildPath: "/app",
				repository: { owner: "", repo: "" },
			});
			setAutoSelectedField(form, "githubId", "gh-1");

			expect(isDirty).toBe(false);
			expect(form.getValues("githubId")).toBe("gh-1");
			expect(form.control._defaultValues.buildPath).toBe("/app");
			expect(form.control._defaultValues.githubId).toBe("gh-1");

			// User edits an unrelated field, then branch auto-select resolves while
			// the edit is still in progress.
			form.setValue("buildPath", "/api", { shouldDirty: true });
			expect(isDirty).toBe(true);

			setAutoSelectedField(form, "branch", "main");
			expect(isDirty).toBe(true);
			expect(form.getValues("buildPath")).toBe("/api");
			expect(form.control._defaultValues.buildPath).toBe("/app");
			expect(form.control._defaultValues.branch).toBe("main");

			// Undoing the unrelated edit must return isDirty to false instead of
			// treating auto-selected githubId/branch as dirty differences.
			form.setValue("buildPath", "/app", { shouldDirty: true });
			expect(isDirty).toBe(false);
		} finally {
			unsubscribe();
		}
	});

	test("tracks manual edits to auto-selected fields and clears when reverted", () => {
		const form = createFormControl<AutoSelectTestValues>({
			defaultValues: {
				githubId: "",
				branch: "",
				buildPath: "/",
				repository: { owner: "", repo: "" },
			},
		});
		let isDirty = false;
		const unsubscribe = form.subscribe({
			formState: { isDirty: true },
			callback: (state) => {
				if (state.isDirty !== undefined) {
					isDirty = state.isDirty;
				}
			},
		});

		try {
			setAutoSelectedField(form, "githubId", "gh-1");
			setAutoSelectedField(form, "branch", "main");
			expect(isDirty).toBe(false);

			form.setValue("branch", "develop", { shouldDirty: true });
			expect(isDirty).toBe(true);

			form.setValue("branch", "main", { shouldDirty: true });
			expect(isDirty).toBe(false);
		} finally {
			unsubscribe();
		}
	});

	test("preserves existing saved branch default when switching repos", () => {
		const form = createFormControl<AutoSelectTestValues>({
			defaultValues: {
				githubId: "gh-1",
				branch: "feature-x",
				buildPath: "/",
				repository: { owner: "acme", repo: "web" },
			},
		});
		let isDirty = false;
		const unsubscribe = form.subscribe({
			formState: { isDirty: true },
			callback: (state) => {
				if (state.isDirty !== undefined) {
					isDirty = state.isDirty;
				}
			},
		});

		try {
			form.setValue(
				"repository",
				{ owner: "acme", repo: "api" },
				{ shouldDirty: true },
			);
			form.setValue("branch", "", { shouldDirty: true });
			setAutoSelectedField(form, "branch", "main");

			expect(isDirty).toBe(true);
			expect(form.control._defaultValues.branch).toBe("feature-x");

			// Switching back to the original repo still warns because the live branch
			// differs from the saved branch default.
			form.setValue(
				"repository",
				{ owner: "acme", repo: "web" },
				{ shouldDirty: true },
			);
			expect(isDirty).toBe(true);
		} finally {
			unsubscribe();
		}
	});
});
