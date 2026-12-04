import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { ProviderFormFooter } from "@/components/shared/provider-form-footer";
import { pickDefaultBranch, pickDefaultProviderId } from "@/lib/provider-form";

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
