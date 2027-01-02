import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { DeploymentsList } from "~/components/dashboard/services/deployments-list";

const state = vi.hoisted(() => ({ queueEmpty: false }));

vi.mock("~/utils/api", () => {
	const mutation = { useMutation: () => ({}) };
	return {
		api: {
			deployment: {
				allCentralized: { useQuery: () => ({ data: [] }) },
				queueList: {
					useQuery: () => ({
						data: state.queueEmpty
							? []
							: [
									{
										id: "job-1",
										data: { titleLog: "Alpha storefront" },
										state: "waiting",
									},
									{
										id: "job-2",
										data: { titleLog: "Beta API" },
										state: "waiting",
									},
								],
					}),
				},
			},
			settings: { isCloud: { useQuery: () => ({ data: false }) } },
			application: { cancelDeployment: mutation },
			compose: { cancelDeployment: mutation },
			useUtils: () => ({}),
		},
	};
});

function render(q?: string, queueEmpty = false) {
	state.queueEmpty = queueEmpty;
	return renderToStaticMarkup(
		createElement(DeploymentsList, {
			search: { status: "queue", q },
			onSearchChange: () => {},
		}),
	);
}

it.each(["  ALPHA ", "job-1"])("filters the Queue for %j", (query) => {
	const html = render(query);
	expect(html).toContain("Alpha storefront");
	expect(html).not.toContain("Beta API");
});

it.each([undefined, "", "   "])(
	"shows every job for a blank query %j",
	(query) => {
		const html = render(query);
		expect(html).toContain("Alpha storefront");
		expect(html).toContain("Beta API");
	},
);

it("distinguishes a search with no matches from an empty queue", () => {
	expect(render("unknown")).toContain("No queued jobs match your search");
	expect(render("unknown", true)).toContain("Queue is empty");
});
