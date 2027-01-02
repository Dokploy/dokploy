import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
	slot: 0,
	values: [] as unknown[],
	deps: [] as (readonly unknown[] | undefined)[],
	query: {} as Record<string, unknown>,
}));

// There is no DOM in these tests, so the components are called as plain functions.
// State survives between renders and effects run only when a dependency changed.
vi.mock("react", async (importOriginal) => ({
	...(await importOriginal<typeof import("react")>()),
	useState: (initial: unknown) => {
		const slot = hooks.slot++;
		if (!(slot in hooks.values)) hooks.values[slot] = initial;
		const setValue = (next: unknown) => {
			hooks.values[slot] =
				typeof next === "function" ? next(hooks.values[slot]) : next;
		};
		return [hooks.values[slot], setValue];
	},
	useEffect: (effect: () => void, deps?: readonly unknown[]) => {
		const slot = hooks.slot++;
		const previous = hooks.deps[slot];
		hooks.deps[slot] = deps;
		if (!previous || !deps || deps.some((d, i) => !Object.is(d, previous[i]))) {
			effect();
		}
	},
}));

vi.mock("~/utils/api", () => ({
	api: {
		docker: {
			getContainersByAppNameMatch: { useQuery: () => hooks.query },
		},
	},
}));

import { DockerTerminalModal } from "@/components/dashboard/settings/web-server/docker-terminal-modal";

type AnyElement = ReactElement<Record<string, any>>;

const findElement = (
	node: ReactNode,
	matches: (element: AnyElement) => boolean,
): AnyElement | undefined => {
	if (Array.isArray(node)) {
		for (const child of node) {
			const found = findElement(child, matches);
			if (found) return found;
		}
		return;
	}
	if (!node || typeof node !== "object" || !("props" in node)) return;
	const element = node as AnyElement;
	if (matches(element)) return element;
	const { type } = element;
	return findElement(
		typeof type === "function" && type.name === "ContainerTerminal"
			? (type as (props: unknown) => ReactNode)(element.props)
			: element.props.children,
		matches,
	);
};

const render = (matches: (element: AnyElement) => boolean) => {
	hooks.slot = 0;
	return findElement(DockerTerminalModal({ appName: "app" }), matches);
};

const terminalContainer = () => {
	const isTerminal = (element: AnyElement) => element.props.id === "terminal";
	// The second render has the state that the effects of the first one set.
	render(isTerminal);
	return render(isTerminal)?.props.containerId;
};

const picker = () =>
	render((element) => "onValueChange" in element.props)?.props;

const pickContainer = (containerId: string) =>
	picker()?.onValueChange(containerId);

const web = { containerId: "web", name: "web", state: "running" };
const queue = { containerId: "queue", name: "queue", state: "running" };

const loaded = (...data: { containerId: string }[]) => ({
	data,
	isPending: false,
	isFetching: false,
	isFetchedAfterMount: true,
});

describe("container selection of the service terminal", () => {
	beforeEach(() => {
		hooks.values = [];
		hooks.deps = [];
		hooks.query = loaded(web, queue);
	});

	it("opens the first container", () => {
		expect(terminalContainer()).toBe("web");
	});

	it("stays connected while the list refetches", () => {
		terminalContainer();
		hooks.query = { ...hooks.query, isFetching: true };
		expect(terminalContainer()).toBe("web");
	});

	it("keeps the picked container when the refetched list changed", () => {
		terminalContainer();
		pickContainer("queue");
		hooks.query = loaded({ ...web }, { ...queue });
		expect(terminalContainer()).toBe("queue");
	});

	it("keeps the container when a refetch returns nothing", () => {
		terminalContainer();
		hooks.query = loaded();
		expect(terminalContainer()).toBe("web");
	});

	it("moves to the first container when the picked one is gone", () => {
		terminalContainer();
		pickContainer("queue");
		hooks.query = loaded({ ...web });
		expect(terminalContainer()).toBe("web");
	});

	it("does not connect to a cached container before the list is fresh", () => {
		hooks.query = {
			...loaded({ ...web, containerId: "removed" }),
			isFetching: true,
			isFetchedAfterMount: false,
		};
		expect(terminalContainer()).not.toBe("removed");
		hooks.query = loaded(web);
		expect(terminalContainer()).toBe("web");
	});

	it("only lets you pick a container once the list is fresh", () => {
		hooks.query = {
			...loaded(web, queue),
			isFetching: true,
			isFetchedAfterMount: false,
		};
		expect(picker()?.disabled).toBe(true);
		hooks.query = loaded(web, queue);
		expect(picker()?.disabled).toBe(false);
		hooks.query = { ...hooks.query, isFetching: true };
		expect(picker()?.disabled).toBe(false);
	});
});
