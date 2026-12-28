import { describe, expect, it } from "vitest";
import {
	layoutServices,
	NODE_HEIGHT,
	NODE_WIDTH,
	type Point,
	placeServices,
	SHELF_HEIGHT,
} from "../../src/components/dashboard/project/canvas-layout";

const hasOverlap = (points: Point[]) =>
	points.some((a, i) =>
		points
			.slice(i + 1)
			.some(
				(b) =>
					Math.abs(a.x - b.x) < NODE_WIDTH &&
					Math.abs(a.y - b.y) < NODE_HEIGHT + SHELF_HEIGHT,
			),
	);

describe("canvas layout", () => {
	it("orders connected services left to right", () => {
		const p = layoutServices(
			["db", "api", "web"],
			[
				{ source: "web", target: "api" },
				{ source: "api", target: "db" },
			],
			4,
		);
		expect(p.web!.x).toBeLessThan(p.api!.x);
		expect(p.api!.x).toBeLessThan(p.db!.x);
	});

	it("places a card right before what it uses", () => {
		const p = layoutServices(
			["web", "api", "db", "worker"],
			[
				{ source: "web", target: "api" },
				{ source: "api", target: "db" },
				{ source: "worker", target: "db" },
			],
			4,
		);
		expect(p.worker!.x).toBe(p.api!.x);
	});

	it("finishes when services use each other", () => {
		const p = layoutServices(
			["a", "b", "c"],
			[
				{ source: "a", target: "b" },
				{ source: "b", target: "a" },
				{ source: "b", target: "c" },
			],
			4,
		);
		expect(Object.keys(p)).toHaveLength(3);
		expect(hasOverlap(Object.values(p))).toBe(false);
	});

	it("keeps moved cards and places the others around them", () => {
		const ids = ["a", "b", "c", "d", "e"];
		const saved = { c: { x: 10, y: 10 } };
		const p = placeServices(ids, [{ source: "a", target: "b" }], saved, 2);
		expect(p.c).toEqual(saved.c);
		expect(hasOverlap(Object.values(p))).toBe(false);
	});
});
