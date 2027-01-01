import { serviceIconSchema } from "@dokploy/server/utils/project-icon-validation";
import { describe, expect, it } from "vitest";
import { bundledIcons, toIconUrl } from "@/lib/bundled-icons";

const svg = (slug: string) => {
	const icon = bundledIcons.find((i) => i.slug === slug);
	return icon && atob(toIconUrl(icon).split(",")[1] ?? "");
};

describe("bundled icons", () => {
	it("can all be saved as the icon of a service", () => {
		for (const icon of bundledIcons) {
			expect(serviceIconSchema.safeParse(toIconUrl(icon)).success).toBe(true);
		}
	});

	it("puts a light background only behind dark logos", () => {
		expect(svg("nextdotjs")).toContain('fill="#fff"');
		expect(svg("mariadb")).toContain('fill="#fff"');
		expect(svg("react")).not.toContain("<rect");
		expect(svg("ansible")).not.toContain("<rect");
	});
});
