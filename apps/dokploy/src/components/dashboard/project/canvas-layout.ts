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

const chunk = <T>(items: T[], size: number) =>
	Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
		items.slice(i * size, (i + 1) * size),
	);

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

const average = (values: number[]) =>
	values.reduce((sum, value) => sum + value, 0) / values.length;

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
					return [id, average(neighbours.map((n) => order.get(n) ?? 0))];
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

const getSides = (from: Box, to: Box): [Side, Side] => {
	if (to.y >= from.y + from.height) return ["bottom", "top"];
	if (from.y >= to.y + to.height) return ["top", "bottom"];
	return to.x >= from.x ? ["right", "left"] : ["left", "right"];
};

/** Lines that leave a card from the same side get their own port, ordered by where they go. */
const getPort = (box: Box, side: Side, others: Box[], other: Box): Port => {
	const vertical = side === "left" || side === "right";
	const sorted = [...others].sort((a, b) =>
		vertical ? a.y - b.y || a.x - b.x : a.x - b.x || a.y - b.y,
	);
	const length = vertical ? box.height : NODE_WIDTH;
	const spacing = Math.min(PORT_SPACING, (length - 32) / sorted.length);
	const shift = (sorted.indexOf(other) - (sorted.length - 1) / 2) * spacing;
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
	const routes = links.flatMap((link) => {
		const from = boxes.get(link.from);
		const to = boxes.get(link.to);
		return from && to ? [{ link, from, to, sides: getSides(from, to) }] : [];
	});
	const othersOn = (box: Box, side: Side) =>
		routes.flatMap((route) => {
			if (route.from === box && route.sides[0] === side) return [route.to];
			if (route.to === box && route.sides[1] === side) return [route.from];
			return [];
		});

	return routes.map(({ link, from, to, sides }) => {
		const start = getPort(from, sides[0], othersOn(from, sides[0]), to);
		const port = getPort(to, sides[1], othersOn(to, sides[1]), from);
		const out = NORMAL[start.side];
		const into = NORMAL[port.side];
		const end = { x: port.x + into.x * ARROW, y: port.y + into.y * ARROW };
		const bend = Math.max(
			36,
			(out.x === 0 ? Math.abs(end.y - start.y) : Math.abs(end.x - start.x)) / 2,
		);
		const a = { x: start.x + out.x * bend, y: start.y + out.y * bend };
		const b = { x: end.x + into.x * bend, y: end.y + into.y * bend };
		const side = { x: into.y * 4.5, y: into.x * 4.5 };
		return {
			link,
			path: `M${start.x} ${start.y} C${a.x} ${a.y} ${b.x} ${b.y} ${end.x} ${end.y}`,
			arrow: `M${end.x - side.x} ${end.y - side.y} L${end.x + side.x} ${end.y + side.y} L${port.x} ${port.y}Z`,
			middle: {
				x: (start.x + 3 * a.x + 3 * b.x + end.x) / 8,
				y: (start.y + 3 * a.y + 3 * b.y + end.y) / 8,
			},
		};
	});
};
