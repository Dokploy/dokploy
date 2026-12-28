import { describe, expect, test } from "vitest";
import {
	type CanvasDomain,
	canvasDomainHref,
	canvasDomainLabel,
	previewCanvasDomains,
} from "../../src/components/dashboard/project/services";

const domain = (overrides: Partial<CanvasDomain> = {}): CanvasDomain => ({
	domainId: "domain-1",
	host: "example.com",
	https: true,
	path: "/",
	enabled: true,
	...overrides,
});

describe("canvasDomainHref", () => {
	test("builds http and https urls and omits the root path", () => {
		expect(canvasDomainHref(domain())).toBe("https://example.com");
		expect(
			canvasDomainHref(domain({ https: false, host: "app.example.com" })),
		).toBe("http://app.example.com");
	});

	test("keeps a non-root path", () => {
		expect(canvasDomainHref(domain({ path: "/docs" }))).toBe(
			"https://example.com/docs",
		);
	});
});

describe("canvasDomainLabel", () => {
	test("shows the host and omits the root path", () => {
		expect(canvasDomainLabel(domain())).toBe("example.com");
	});

	test("includes a non-root path so routes stay distinct", () => {
		expect(canvasDomainLabel(domain({ path: "/api" }))).toBe("example.com/api");
		expect(canvasDomainLabel(domain({ path: "/admin" }))).toBe(
			"example.com/admin",
		);
	});
});

describe("previewCanvasDomains", () => {
	test("shows every domain when there are five or fewer", () => {
		const domains = [1, 2, 3, 4, 5].map((n) =>
			domain({ domainId: `domain-${n}`, host: `${n}.example.com` }),
		);

		expect(previewCanvasDomains(domains)).toHaveLength(5);
	});

	test("caps the card at five domains", () => {
		const domains = [1, 2, 3, 4, 5, 6].map((n) =>
			domain({ domainId: `domain-${n}`, host: `${n}.example.com` }),
		);

		expect(previewCanvasDomains(domains).map((item) => item.host)).toEqual([
			"1.example.com",
			"2.example.com",
			"3.example.com",
			"4.example.com",
			"5.example.com",
		]);
	});
});
