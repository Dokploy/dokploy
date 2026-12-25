import chunk from "lodash/chunk";
import mean from "lodash/mean";

export type Point = { x: number; y: number };
export type Box = Point & { width: number; height: number };
export type Link = { from: string; to: string };

export const NODE_WIDTH = 220;
export const NODE_HEIGHT = 96;
/** How far the second card of a replicated service shows behind the first. */
export const STACK_OFFSET = 6;

const COLUMN_GAP = 60;
const ROW_GAP = 90;
const MAX_ROW = 6;

const GRID_STEP = { x: 260, y: 170 };
const GRID_GAP = 34;

/** The default place of each service: rows of equal steps, taller only when a card needs it. */
export const gridPositions = (
	ids: string[],
	columns: number,
	heightOf: (id: string) => number,
): Record<string, Point> => {
	const positions: Record<string, Point> = {};
	let y = 0;
	for (const row of chunk(ids, columns)) {
		row.forEach((id, i) => {
			positions[id] = { x: i * GRID_STEP.x, y };
		});
		y += Math.max(GRID_STEP.y, Math.max(...row.map(heightOf)) + GRID_GAP);
	}
	return positions;
};

/** How far each service is from the end of its dependency chain, with databases at 0. */
const getLevels = (ids: string[], links: Link[]) => {
	const levels = new Map<string, number>();
	const visiting = new Set<string>();
	const visit = (id: string): number => {
		const known = levels.get(id);
		if (known !== undefined) return known;
		visiting.add(id);
		let level = 0;
		for (const link of links) {
			// Skipping a service that is still being visited breaks the cycle.
			if (link.from !== id || visiting.has(link.to)) continue;
			level = Math.max(level, visit(link.to) + 1);
		}
		visiting.delete(id);
		levels.set(id, level);
		return level;
	};
	for (const id of ids) visit(id);
	return levels;
};

/**
 * Puts what everything depends on at the bottom and what depends on it above.
 * Services without connections go in rows of their own below the rest.
 */
export const arrangeByConnections = (
	ids: string[],
	links: Link[],
	heightOf: (id: string) => number,
): Record<string, Point> => {
	const connected = ids.filter((id) =>
		links.some((link) => link.from === id || link.to === id),
	);
	const levels = getLevels(connected, links);
	const top = Math.max(-1, ...levels.values());
	const layers = Array.from({ length: top + 1 }, (_, i) =>
		connected.filter((id) => levels.get(id) === top - i),
	);

	// Placing each service near the average of its neighbours keeps most lines from crossing.
	const order = new Map(connected.map((id) => [id, 0]));
	const index = (layer: string[]) => {
		layer.forEach((id, i) => {
			order.set(id, i - (layer.length - 1) / 2);
		});
	};
	layers.forEach(index);
	for (let pass = 0; pass < 4; pass++) {
		for (const layer of pass % 2 === 0 ? layers : [...layers].reverse()) {
			const target = new Map(
				layer.map((id) => {
					const neighbours = links.flatMap((link) =>
						link.from === id ? [link.to] : link.to === id ? [link.from] : [],
					);
					return [id, mean(neighbours.map((n) => order.get(n) ?? 0))];
				}),
			);
			layer.sort((a, b) => (target.get(a) ?? 0) - (target.get(b) ?? 0));
			index(layer);
		}
	}

	const loose = ids.filter((id) => !connected.includes(id));
	const rows = [...layers, loose].flatMap((layer) => chunk(layer, MAX_ROW));
	const widest = Math.max(1, ...rows.map((row) => row.length));
	const step = NODE_WIDTH + COLUMN_GAP;

	const positions: Record<string, Point> = {};
	let y = 0;
	for (const row of rows) {
		const offset = ((widest - row.length) * step) / 2;
		row.forEach((id, i) => {
			positions[id] = { x: offset + i * step, y };
		});
		y += Math.max(...row.map(heightOf)) + ROW_GAP;
	}
	return positions;
};

type Side = "top" | "bottom" | "left" | "right";
type Port = Point & { side: Side };

const PORT_SPACING = 48;
const ARROW = 7;

const NORMAL: Record<Side, Point> = {
	top: { x: 0, y: -1 },
	bottom: { x: 0, y: 1 },
	left: { x: -1, y: 0 },
	right: { x: 1, y: 0 },
};

type Sides = [Side, Side];

const facingSides = (from: Box, to: Box): Sides => {
	if (to.y >= from.y + from.height) return ["bottom", "top"];
	if (from.y >= to.y + to.height) return ["top", "bottom"];
	return to.x >= from.x ? ["right", "left"] : ["left", "right"];
};

const DETOURS: Sides[] = [
	["right", "right"],
	["bottom", "bottom"],
	["top", "top"],
	["left", "left"],
];

export const contains = (box: Box, { x, y }: Point) =>
	x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;

const getCurve = (start: Port, target: Port) => {
	const out = NORMAL[start.side];
	const into = NORMAL[target.side];
	const end = { x: target.x + into.x * ARROW, y: target.y + into.y * ARROW };
	const distance = Math.hypot(end.x - start.x, end.y - start.y);
	const across = Math.abs(out.x === 0 ? end.y - start.y : end.x - start.x) / 2;
	const bend =
		start.side === target.side
			? Math.min(90, 36 + distance * 0.1)
			: Math.max(36, across);
	return {
		start,
		a: { x: start.x + out.x * bend, y: start.y + out.y * bend },
		b: { x: end.x + into.x * bend, y: end.y + into.y * bend },
		end,
		into,
	};
};

type Curve = ReturnType<typeof getCurve>;

const pointAt = ({ start, a, b, end }: Curve, t: number): Point => {
	const u = 1 - t;
	const mix = (axis: "x" | "y") =>
		u ** 3 * start[axis] +
		3 * u ** 2 * t * a[axis] +
		3 * u * t ** 2 * b[axis] +
		t ** 3 * end[axis];
	return { x: mix("x"), y: mix("y") };
};

const SAMPLES = Array.from({ length: 15 }, (_, i) => (i + 1) / 16);

/** The facing sides, unless the line would run behind another card and going around avoids it. */
const getSides = (from: Box, to: Box, boxes: Box[]): Sides => {
	const others = boxes.filter((box) => box !== from && box !== to);
	const hidden = (sides: Sides) => {
		const curve = getCurve(getPort(from, sides[0]), getPort(to, sides[1]));
		return SAMPLES.filter((t) => {
			const point = pointAt(curve, t);
			return others.some((box) => contains(box, point));
		}).length;
	};
	let best = facingSides(from, to);
	let fewest = hidden(best);
	for (const sides of DETOURS) {
		if (fewest === 0) break;
		const count = hidden(sides);
		if (count < fewest) {
			best = sides;
			fewest = count;
		}
	}
	return best;
};

const getPort = (box: Box, side: Side, index = 0, count = 1): Port => {
	const vertical = side === "left" || side === "right";
	const length = vertical ? box.height : NODE_WIDTH;
	const spacing = Math.min(PORT_SPACING, (length - 32) / count);
	const shift = (index - (count - 1) / 2) * spacing;
	return {
		side,
		x: vertical
			? box.x + (side === "right" ? box.width : 0)
			: box.x + NODE_WIDTH / 2 + shift,
		y: vertical
			? box.y + box.height / 2 + shift
			: box.y + (side === "bottom" ? box.height : 0),
	};
};

export const routeLinks = <T extends Link>(
	links: T[],
	boxes: Map<string, Box>,
) => {
	const all = [...boxes.values()];
	const routes = links.flatMap((link) => {
		const from = boxes.get(link.from);
		const to = boxes.get(link.to);
		return from && to
			? [{ link, from, to, sides: getSides(from, to, all) }]
			: [];
	});
	type Route = (typeof routes)[number];

	/** Every line on a side gets its own port, ordered by where it goes. */
	const portOf = (route: Route, box: Box, side: Side) => {
		const farEnd = (r: Route) => (r.from === box ? r.to : r.from);
		const vertical = side === "left" || side === "right";
		const onSide = routes
			.filter(
				(r) =>
					(r.from === box && r.sides[0] === side) ||
					(r.to === box && r.sides[1] === side),
			)
			.sort((r1, r2) => {
				const a = farEnd(r1);
				const b = farEnd(r2);
				return vertical ? a.y - b.y || a.x - b.x : a.x - b.x || a.y - b.y;
			});
		return getPort(box, side, onSide.indexOf(route), onSide.length);
	};

	return routes.map((route) => {
		const { link, from, to, sides } = route;
		const target = portOf(route, to, sides[1]);
		const curve = getCurve(portOf(route, from, sides[0]), target);
		const { start, a, b, end, into } = curve;
		const wing = { x: into.y * 4.5, y: into.x * 4.5 };
		const isMutual = links.some(
			(other) => other.from === link.to && other.to === link.from,
		);
		return {
			link,
			path: `M${start.x} ${start.y} C${a.x} ${a.y} ${b.x} ${b.y} ${end.x} ${end.y}`,
			arrow: `M${end.x - wing.x} ${end.y - wing.y} L${end.x + wing.x} ${end.y + wing.y} L${target.x} ${target.y}Z`,
			// Two services that use each other get parallel lines, so their labels sit near opposite ends.
			label: pointAt(curve, isMutual ? 0.3 : 0.5),
		};
	});
};
