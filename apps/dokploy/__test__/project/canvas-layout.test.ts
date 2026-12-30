import { describe, expect, it } from "vitest";
import {
	type Card,
	connectionLines,
	connectionSides,
	layoutServices,
	NODE_HEIGHT,
	NODE_WIDTH,
	type Point,
	placeServices,
	VOLUME_HEIGHT,
} from "../../src/components/dashboard/project/canvas-layout";

const hasOverlap = (points: Point[]) =>
	points.some((a, i) =>
		points
			.slice(i + 1)
			.some(
				(b) =>
					Math.abs(a.x - b.x) < NODE_WIDTH &&
					Math.abs(a.y - b.y) < NODE_HEIGHT + VOLUME_HEIGHT,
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

describe("connection lines", () => {
	const card = (x: number, y: number, height = NODE_HEIGHT) => ({
		x,
		y,
		height,
	});
	const origin = card(0, 0);
	const connectionLine = (from: Card, to: Card) =>
		connectionLines([{ source: "a", target: "b" }], { a: from, b: to })[0]!;
	const pathPoints = (path: string) =>
		[...path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => ({
			x: Number(x),
			y: Number(y),
		}));

	it.each([
		["right", card(500, 0), ["right", "left"]],
		["left", card(-500, 0), ["left", "right"]],
		["below", card(40, 400), ["bottom", "top"]],
		["above", card(-40, -400), ["top", "bottom"]],
		["below, too close beside", card(NODE_WIDTH + 20, 400), ["bottom", "top"]],
		["far right and below", card(500, 900), ["right", "left"]],
		["on top of it", card(20, 10), ["right", "left"]],
	])("uses the facing sides when the other card is %s", (_, to, sides) => {
		expect(connectionSides(origin, to)).toEqual(sides);
	});

	it("leaves from under the volumes row", () => {
		const height = NODE_HEIGHT + VOLUME_HEIGHT;
		expect(connectionLine(card(0, 0, height), card(0, 400)).path).toMatch(
			new RegExp(`^M ${NODE_WIDTH / 2} ${height} C`),
		);
	});

	it.each([card(600, 80), card(-600, 80), card(30, 160), card(30, -160)])(
		"never bends past either card (%o)",
		(to) => {
			const points = pathPoints(connectionLine(origin, to).path);
			const [first, last] = [points[0]!, points.at(-1)!];
			for (const { x, y } of points) {
				expect(x).toBeGreaterThanOrEqual(Math.min(first.x, last.x));
				expect(x).toBeLessThanOrEqual(Math.max(first.x, last.x));
				expect(y).toBeGreaterThanOrEqual(Math.min(first.y, last.y));
				expect(y).toBeLessThanOrEqual(Math.max(first.y, last.y));
			}
		},
	);

	it.each([
		card(NODE_WIDTH + 96, 700),
		card(-NODE_WIDTH - 96, 700),
		card(200, 400),
		card(200, -400),
	])("tilts the arrow with a line that is still turning (%o)", (to) => {
		const { path, arrow } = connectionLine(origin, to);
		const [, , control, tip] = pathPoints(path);
		const atCard =
			(Math.atan2(tip!.y - control!.y, tip!.x - control!.x) * 180) / Math.PI;
		const tilt = Math.abs(arrow.angle - atCard);
		expect(Math.min(tilt, 360 - tilt)).toBeGreaterThan(0);
		expect(Math.min(tilt, 360 - tilt)).toBeLessThan(30);
	});

	it.each([
		["right", card(500, 0), 0],
		["left", card(-500, 0), 180],
		["down", card(0, 400), 90],
		["up", card(0, -400), -90],
	])("points the arrow %s, towards the service in use", (_, to, angle) => {
		expect(connectionLine(origin, to).arrow.angle).toBeCloseTo(angle);
	});

	it("keeps both arrows apart when two services use each other", () => {
		const other = card(500, 0);
		const there = connectionLine(origin, other).arrow;
		const back = connectionLine(other, origin).arrow;
		expect(Math.abs(there.x - back.x)).toBeGreaterThan(20);
	});

	it("gives every line its own spot, in the order of the cards", () => {
		const lines = connectionLines(
			["low", "high", "middle"].map((target) => ({ source: "app", target })),
			{
				app: card(0, 200),
				high: card(500, 0),
				middle: card(500, 200),
				low: card(500, 400),
			},
		);
		const at = Object.fromEntries(lines.map((l) => [l.target, l.start.at]));
		expect(at.high).toBeLessThan(at.middle!);
		expect(at.middle).toBe(NODE_HEIGHT / 2);
		expect(at.low).toBeGreaterThan(at.middle!);
	});

	it("puts a near card's line outside a far one's, so they don't cross", () => {
		const [far, near] = connectionLines(
			[
				{ source: "app", target: "far" },
				{ source: "app", target: "near" },
			],
			{ app: card(0, 330), far: card(-712, 0), near: card(-408, 45) },
		);
		expect(near!.start.at).toBeLessThan(far!.start.at);
	});

	it("keeps many lines on the card", () => {
		const targets = Array.from({ length: 12 }, (_, i) => `t${i}`);
		const lines = connectionLines(
			targets.map((target) => ({ source: "app", target })),
			{
				app: card(0, 0),
				...Object.fromEntries(targets.map((t, i) => [t, card(500, i * 200)])),
			},
		);
		const spots = lines.map((l) => l.start.at);
		expect(new Set(spots).size).toBe(12);
		expect(Math.min(...spots)).toBeGreaterThan(0);
		expect(Math.max(...spots)).toBeLessThan(NODE_HEIGHT);
	});

	it("uses one spot for two services that use each other", () => {
		const [there, back] = connectionLines(
			[
				{ source: "a", target: "b" },
				{ source: "b", target: "a" },
			],
			{ a: origin, b: card(500, 0) },
		);
		expect(there!.start).toEqual(back!.end);
		expect(there!.end).toEqual(back!.start);
	});

	it.each([
		["below", card(80, NODE_HEIGHT + 20), "x"],
		["above", card(-80, -NODE_HEIGHT - 20), "x"],
		["beside", card(NODE_WIDTH + 20, 30), "y"],
	] as const)("is a straight line to a card right %s", (_, to, axis) => {
		const line = connectionLine(origin, to);
		const spots = pathPoints(line.path).map((point) => point[axis]);
		expect(new Set(spots).size).toBe(1);
		expect(line.start.at).toBeGreaterThan(0);
		expect(line.end.at).toBeGreaterThan(0);
	});

	it.each([
		["below right", card(225, NODE_HEIGHT + 8), ["right", "top"]],
		["below left", card(-225, NODE_HEIGHT + 8), ["left", "top"]],
		["above right", card(225, -NODE_HEIGHT - 8), ["top", "left"]],
		["above left", card(-225, -NODE_HEIGHT - 8), ["top", "right"]],
		["right, a bit lower", card(NODE_WIDTH + 8, 70), ["bottom", "left"]],
		["right, a bit higher", card(NODE_WIDTH + 8, -70), ["top", "left"]],
	])("goes around the corner to a close card %s", (_, to, sides) => {
		expect(connectionSides(origin, to)).toEqual(sides);
		expect(connectionSides(to, origin)).toEqual([...sides].reverse());
	});
});
