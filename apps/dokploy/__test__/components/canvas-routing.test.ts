import { describe, expect, it } from "vitest";
import {
	type Box,
	gridPositions,
	type Link,
} from "../../src/components/dashboard/project/canvas-layout";
import { routeLinks } from "../../src/components/dashboard/project/canvas-routing";

const LABEL_WIDTH = 96;

const link = (from: string, to: string) => ({ from, to });
const box = (x: number, y: number, height = 100): Box => ({
	x,
	y,
	width: 220,
	height,
});
const route = (links: Link[], boxes: Record<string, Box>) =>
	routeLinks(links, new Map(Object.entries(boxes)), () => LABEL_WIDTH);

const isBehind = (card: Box, { x, y }: { x: number; y: number }) =>
	x > card.x &&
	x < card.x + card.width &&
	y > card.y &&
	y < card.y + card.height;

const labelCovers = (card: Box, { x, y }: { x: number; y: number }) =>
	x + LABEL_WIDTH / 2 > card.x &&
	x - LABEL_WIDTH / 2 < card.x + card.width &&
	y + 11 > card.y &&
	y - 11 < card.y + card.height;

describe("routeLinks", () => {
	it("starts and ends at the sides that face each other", () => {
		const [down] = route([link("a", "b")], { a: box(0, 0), b: box(0, 300) });
		expect(down?.path).toMatch(/^M110 100 /);
		expect(down?.arrow).toMatch(/L110 300Z$/);

		const [right] = route([link("a", "b")], { a: box(0, 0), b: box(400, 0) });
		expect(right?.path).toMatch(/^M220 50 /);
		expect(right?.arrow).toMatch(/L400 50Z$/);
	});

	it("gives lines on the same side their own port", () => {
		const routes = route([link("a", "c"), link("b", "c")], {
			a: box(0, 0),
			b: box(400, 0),
			c: box(200, 300),
		});
		const ends = routes.map(({ arrow }) => arrow.split("L").at(-1));
		expect(new Set(ends).size).toBe(2);
	});

	it("keeps the lines and labels of two services that use each other apart", () => {
		const [there, back] = route([link("a", "b"), link("b", "a")], {
			a: box(0, 0),
			b: box(0, 200),
		});
		const startX = (path = "") => Number(path.match(/^M([\d.]+)/)?.[1]);
		expect(startX(there?.path)).not.toBe(startX(back?.path));

		const [a, b] = [there?.label, back?.label];
		expect(a && b).toBeTruthy();
		expect(
			Math.abs((a?.x ?? 0) - (b?.x ?? 0)) >= LABEL_WIDTH ||
				Math.abs((a?.y ?? 0) - (b?.y ?? 0)) >= 22,
		).toBe(true);
	});

	it.each([1, 2, 3, 4])(
		"keeps every line and label off the cards in a grid of %i columns",
		(columns) => {
			const ids = Array.from({ length: 13 }, (_, i) => `s${i}`);
			const heightOf = (id: string) =>
				[96, 136, 170][Number(id.slice(1)) % 3] ?? 96;
			const boxes = Object.fromEntries(
				Object.entries(gridPositions(ids, columns, heightOf)).map(
					([id, { x, y }]) => [id, box(x, y, heightOf(id))],
				),
			);
			const links = ids.flatMap((id, i) =>
				[2, 5, 9].map((step) => link(id, `s${(i + step) % ids.length}`)),
			);

			for (const { link: at, points, label } of route(links, boxes)) {
				const name = `${at.from} to ${at.to}`;
				const inner = points.slice(1);
				const cards = Object.values(boxes);
				expect(
					inner.some((point) => cards.some((card) => isBehind(card, point))),
					name,
				).toBe(false);
				expect(
					!!label && cards.some((card) => labelCovers(card, label)),
					name,
				).toBe(false);
			}
		},
	);

	it("still draws a line when the cards leave no way between them", () => {
		const [only] = route([link("a", "b")], {
			a: box(0, 0),
			b: box(20, 20),
			c: box(-100, -40, 400),
		});
		expect(only?.path).toMatch(/^M/);
	});

	it("skips a connection to a service that is not on the canvas", () => {
		expect(route([link("a", "b")], { a: box(0, 0) })).toEqual([]);
	});
});
