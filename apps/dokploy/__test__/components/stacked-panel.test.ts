import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import {
	StackedPanel,
	StackedPanelHost,
} from "~/components/dashboard/application/deployments/show-deployment";
import { ServiceDrawerClosingContext } from "~/components/dashboard/project/service-layout";

vi.mock("react-dom", async (importOriginal) => ({
	...(await importOriginal<typeof import("react-dom")>()),
	createPortal: (children: ReactNode) => children,
}));

afterEach(() => {
	vi.unstubAllGlobals();
});

it.each([
	{ closing: false, hosted: false, animation: "animate-in" },
	{ closing: true, hosted: false, animation: "animate-out" },
	{ closing: true, hosted: true, animation: "animate-in" },
])(
	"renders $animation when drawer closing=$closing and dialog hosted=$hosted",
	({ closing, hosted, animation }) => {
		vi.stubGlobal("document", { querySelector: () => null, body: {} });
		const panel = createElement(StackedPanel, {
			title: "Logs",
			onClose: vi.fn(),
			children: null,
		});
		const html = renderToStaticMarkup(
			createElement(
				ServiceDrawerClosingContext.Provider,
				{ value: closing },
				createElement(
					StackedPanelHost.Provider,
					{ value: hosted ? document.body : null },
					panel,
				),
			),
		);
		expect(html).toContain(animation);
	},
);
