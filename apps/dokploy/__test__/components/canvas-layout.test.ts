import { describe, expect, it } from "vitest";
import {
	arrangeByConnections,
	gridPositions,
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

	it("keeps the rows as short as asked", () => {
		const callers = ["a", "b", "c", "d", "e", "f"];
		const links = callers.map((id) => link(id, "db"));
		const positions = arrangeByConnections(
			[...callers, "db"],
			links,
			() => 100,
			2,
		);
		expect(new Set(callers.map((id) => positions[id]?.x)).size).toBe(2);
		expect(new Set(callers.map((id) => positions[id]?.y)).size).toBe(3);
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
