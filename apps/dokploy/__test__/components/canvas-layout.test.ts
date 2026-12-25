import { describe, expect, it } from "vitest";
import {
	arrangeByConnections,
	type Box,
	contains,
	gridPositions,
	routeLinks,
} from "../../src/components/dashboard/project/canvas-layout";

const link = (from: string, to: string) => ({ from, to });
const arrange = (ids: string[], links: ReturnType<typeof link>[]) =>
	arrangeByConnections(ids, links, () => 100);

describe("arrangeByConnections", () => {
	it("stacks services from the entry point down to the databases", () => {
		const positions = arrange(
			["cache", "db", "worker", "api", "web"],
			[
				link("web", "api"),
				link("api", "db"),
				link("api", "cache"),
				link("worker", "db"),
				link("worker", "cache"),
			],
		);

		expect(positions.web?.y).toBe(0);
		expect(positions.api?.y).toBe(positions.worker?.y);
		expect(positions.db?.y).toBe(positions.cache?.y);
		expect(positions.api?.y).toBeGreaterThan(positions.web?.y ?? 0);
		expect(positions.db?.y).toBeGreaterThan(positions.api?.y ?? 0);
	});

	it("places every service of a cycle", () => {
		const positions = arrange(
			["a", "b", "c"],
			[link("a", "b"), link("b", "c"), link("c", "a")],
		);
		expect(Object.keys(positions).sort()).toEqual(["a", "b", "c"]);
	});

	it("puts services without connections below the others", () => {
		const positions = arrange(["loose", "api", "db"], [link("api", "db")]);
		expect(positions.loose?.y).toBeGreaterThan(positions.db?.y ?? 0);
	});

	it("never puts two services in the same place", () => {
		const ids = Array.from({ length: 20 }, (_, i) => `s${i}`);
		const positions = arrange(
			ids,
			ids.slice(1, 15).map((id) => link("s0", id)),
		);
		const places = Object.values(positions).map(({ x, y }) => `${x},${y}`);
		expect(new Set(places).size).toBe(ids.length);
	});

	it("keeps rows apart when a card is taller", () => {
		const positions = arrangeByConnections(
			["api", "db"],
			[link("api", "db")],
			(id) => (id === "api" ? 300 : 100),
		);
		expect(positions.db?.y).toBeGreaterThan(300);
	});
});

describe("gridPositions", () => {
	it("moves the next row down only when a card needs the room", () => {
		const heights: Record<string, number> = { b: 210 };
		const positions = gridPositions(
			["a", "b", "c", "d", "e"],
			2,
			(id) => heights[id] ?? 96,
		);
		expect(positions).toEqual({
			a: { x: 0, y: 0 },
			b: { x: 260, y: 0 },
			c: { x: 0, y: 244 },
			d: { x: 260, y: 244 },
			e: { x: 0, y: 414 },
		});
	});
});

describe("routeLinks", () => {
	const box = (x: number, y: number): Box => ({
		x,
		y,
		width: 220,
		height: 100,
	});

	it("starts and ends at the sides that face each other", () => {
		const [down] = routeLinks(
			[link("a", "b")],
			new Map([
				["a", box(0, 0)],
				["b", box(0, 300)],
			]),
		);
		expect(down?.path).toMatch(/^M110 100 /);
		expect(down?.arrow).toMatch(/L110 300Z$/);

		const [right] = routeLinks(
			[link("a", "b")],
			new Map([
				["a", box(0, 0)],
				["b", box(400, 0)],
			]),
		);
		expect(right?.path).toMatch(/^M220 50 /);
		expect(right?.arrow).toMatch(/L400 50Z$/);
	});

	it("gives lines on the same side their own port", () => {
		const routes = routeLinks(
			[link("a", "c"), link("b", "c")],
			new Map([
				["a", box(0, 0)],
				["b", box(400, 0)],
				["c", box(200, 300)],
			]),
		);
		const ends = routes.map((route) => route.arrow.split("L").at(-1));
		expect(new Set(ends).size).toBe(2);
	});

	it("keeps the lines and labels of two services that use each other apart", () => {
		const [there, back] = routeLinks(
			[link("a", "b"), link("b", "a")],
			new Map([
				["a", box(0, 0)],
				["b", box(0, 200)],
			]),
		);
		const startX = (path = "") => Number(path.match(/^M([\d.]+)/)?.[1]);
		expect(startX(there?.path)).not.toBe(startX(back?.path));
		expect(
			Math.abs((there?.label.y ?? 0) - (back?.label.y ?? 0)),
		).toBeGreaterThan(22);
	});

	it.each([1, 4])(
		"goes around the cards in between in a grid of %i columns",
		(columns) => {
			const ids = ["web", "api", "worker", "db", "cache"];
			const grid = gridPositions(ids, columns, () => 100);
			const boxes = new Map(
				Object.entries(grid).map(([id, { x, y }]) => [id, box(x, y)]),
			);
			const routes = routeLinks(
				[
					link("web", "api"),
					link("api", "db"),
					link("api", "cache"),
					link("worker", "db"),
					link("worker", "cache"),
				],
				boxes,
			);
			for (const route of routes) {
				const covering = [...boxes].filter(([, b]) => contains(b, route.label));
				expect(covering).toEqual([]);
			}
		},
	);

	it("skips a connection to a service that is not on the canvas", () => {
		expect(routeLinks([link("a", "b")], new Map([["a", box(0, 0)]]))).toEqual(
			[],
		);
	});
});
