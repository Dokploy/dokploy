export type Point = { x: number; y: number };
export type Card = Point & { height: number };
export type Side = "left" | "right" | "top" | "bottom";
export type Connection = { source: string; target: string };

export const NODE_WIDTH = 240;
export const HEADER_HEIGHT = 48;
export const USAGE_HEIGHT = 36;
/** The row with volumes at the bottom of a card. Its room is always kept, so adding one moves nothing. */
export const VOLUME_HEIGHT = 36;
/** A card without volumes, with its top and bottom border. */
export const NODE_HEIGHT = HEADER_HEIGHT + USAGE_HEIGHT + 2;
const COLUMN_GAP = 96;
const ROW_GAP = 32;
const STEP_X = NODE_WIDTH + COLUMN_GAP;
const STEP_Y = NODE_HEIGHT + VOLUME_HEIGHT + ROW_GAP;

/** Puts what uses a service to the left of it, and services with no connections in a grid underneath. */
export const layoutServices = (
	ids: string[],
	connections: Connection[],
	gridColumns: number,
): Record<string, Point> => {
	const linked = new Set(connections.flatMap((c) => [c.source, c.target]));
	const parents = new Map<string, string[]>();
	const children = new Map<string, string[]>();
	for (const { source, target } of connections) {
		parents.set(target, [...(parents.get(target) ?? []), source]);
		children.set(source, [...(children.get(source) ?? []), target]);
	}

	const depths = new Map<string, number>();
	const depthOf = (id: string): number => {
		const known = depths.get(id);
		if (known !== undefined) return known;
		// Two services can use each other; this placeholder ends the loop.
		depths.set(id, -1);
		const depth = Math.max(
			0,
			...(parents.get(id) ?? []).map((parent) => depthOf(parent) + 1),
		);
		depths.set(id, depth);
		return depth;
	};

	const connected = ids.filter((id) => linked.has(id));
	for (const id of connected) depthOf(id);
	// Right to left, each card moves next to what it uses, so fewer lines run behind other cards.
	for (const id of [...connected].sort((a, b) => depthOf(b) - depthOf(a))) {
		const later = (children.get(id) ?? [])
			.map(depthOf)
			.filter((depth) => depth > depthOf(id));
		if (later.length) depths.set(id, Math.min(...later) - 1);
	}

	const columns: string[][] = [];
	for (const id of connected) {
		const depth = depthOf(id);
		columns[depth] = [...(columns[depth] ?? []), id];
	}
	const filled = columns.filter(Boolean);
	const tallest = Math.max(0, ...filled.map((column) => column.length));

	const positions: Record<string, Point> = {};
	filled.forEach((column, index) => {
		const averageParentY = (id: string) => {
			const ys = (parents.get(id) ?? []).flatMap((p) => positions[p]?.y ?? []);
			return ys.length ? ys.reduce((sum, y) => sum + y, 0) / ys.length : 0;
		};
		const top = ((tallest - column.length) * STEP_Y) / 2;
		const sorted = [...column].sort(
			(a, b) => averageParentY(a) - averageParentY(b),
		);
		sorted.forEach((id, row) => {
			positions[id] = { x: index * STEP_X, y: top + row * STEP_Y };
		});
	});

	ids
		.filter((id) => !linked.has(id))
		.forEach((id, index) => {
			positions[id] = {
				x: (index % gridColumns) * STEP_X,
				y: (tallest + Math.floor(index / gridColumns)) * STEP_Y,
			};
		});
	return positions;
};

const overlaps = (a: Point, b: Point) =>
	Math.abs(a.x - b.x) < NODE_WIDTH &&
	Math.abs(a.y - b.y) < NODE_HEIGHT + VOLUME_HEIGHT;

/** Keeps the cards someone moved where they are, and moves the rest out of their way. */
export const placeServices = (
	ids: string[],
	connections: Connection[],
	saved: Record<string, Point>,
	gridColumns: number,
): Record<string, Point> => {
	const automatic = layoutServices(ids, connections, gridColumns);
	const placed: Record<string, Point> = {};
	for (const id of ids) if (saved[id]) placed[id] = saved[id];
	for (const id of ids) {
		if (placed[id]) continue;
		const point = { ...automatic[id]! };
		while (Object.values(placed).some((other) => overlaps(point, other))) {
			point.y += STEP_Y;
		}
		placed[id] = point;
	}
	return placed;
};

/** Less room than this between two cards and a line leaves from the top or bottom instead. */
const MIN_BEND = 48;

export const cardHeight = (hasVolumes: boolean) =>
	NODE_HEIGHT + (hasVolumes ? VOLUME_HEIGHT : 0);

/** The sides of two cards that face each other, so a line never loops around a card. */
export const connectionSides = (from: Card, to: Card): [Side, Side] => {
	const toRight = to.x - (from.x + NODE_WIDTH);
	const toLeft = from.x - (to.x + NODE_WIDTH);
	if (Math.max(toRight, toLeft) < MIN_BEND) {
		if (to.y >= from.y + from.height) return ["bottom", "top"];
		if (from.y >= to.y + to.height) return ["top", "bottom"];
	}
	return toRight >= toLeft ? ["right", "left"] : ["left", "right"];
};

/** Where a line meets a card: a side, and how far along it from the top or left. */
export type Port = { side: Side; at: number };

const PORT_GAP = 22;
/** Keeps lines off the rounded corners. */
const PORT_INSET = 22;

const isVertical = (side: Side) => side === "top" || side === "bottom";

const portPoint = (card: Card, { side, at }: Port): Point => {
	if (side === "top") return { x: card.x + at, y: card.y };
	if (side === "bottom") return { x: card.x + at, y: card.y + card.height };
	return {
		x: side === "left" ? card.x : card.x + NODE_WIDTH,
		y: card.y + at,
	};
};

/** Past the middle, so the arrows of two services that use each other don't land on the same spot. */
const ARROW_AT = 0.6;

const curve = (start: Point, end: Point, vertical: boolean) => {
	const distance = vertical ? end.y - start.y : end.x - start.x;
	const length = Math.abs(distance);
	const bend =
		Math.sign(distance) * Math.max(length / 2, Math.min(MIN_BEND, length));
	const startBend = vertical
		? { x: start.x, y: start.y + bend }
		: { x: start.x + bend, y: start.y };
	const endBend = vertical
		? { x: end.x, y: end.y - bend }
		: { x: end.x - bend, y: end.y };

	const t = ARROW_AT;
	const u = 1 - t;
	const along = (axis: "x" | "y") =>
		u ** 3 * start[axis] +
		3 * u ** 2 * t * startBend[axis] +
		3 * u * t ** 2 * endBend[axis] +
		t ** 3 * end[axis];
	const direction = (axis: "x" | "y") =>
		u ** 2 * (startBend[axis] - start[axis]) +
		2 * u * t * (endBend[axis] - startBend[axis]) +
		t ** 2 * (end[axis] - endBend[axis]);

	return {
		path: `M ${start.x} ${start.y} C ${startBend.x} ${startBend.y}, ${endBend.x} ${endBend.y}, ${end.x} ${end.y}`,
		arrow: {
			x: along("x"),
			y: along("y"),
			angle: (Math.atan2(direction("y"), direction("x")) * 180) / Math.PI,
		},
	};
};

export type ConnectionLine = Connection &
	ReturnType<typeof curve> & { start: Port; end: Port };

/** How steeply a line leaves a card. A near card needs a steeper line than a far one at the same height. */
const slope = (card: Card, other: Card, side: Side) => {
	const dx = other.x - card.x;
	const dy = other.y - card.y;
	return isVertical(side)
		? dx / Math.max(1, Math.abs(dy) - NODE_HEIGHT)
		: dy / Math.max(1, Math.abs(dx) - NODE_WIDTH);
};

/** Every line gets its own spot on a side, ordered by slope so they don't cross next to the card. */
export const connectionLines = (
	connections: Connection[],
	cards: Record<string, Card>,
): ConnectionLine[] => {
	const visible = connections.flatMap(({ source, target }) => {
		const from = cards[source];
		const to = cards[target];
		if (!from || !to) return [];
		return [{ source, target, from, to, sides: connectionSides(from, to) }];
	});

	const neighbours = new Map<string, Map<string, number>>();
	const attach = (id: string, side: Side, otherId: string) => {
		const key = `${id}:${side}`;
		const onSide = neighbours.get(key) ?? new Map<string, number>();
		onSide.set(otherId, slope(cards[id]!, cards[otherId]!, side));
		neighbours.set(key, onSide);
	};
	for (const { source, target, sides } of visible) {
		attach(source, sides[0], target);
		attach(target, sides[1], source);
	}

	const ports = new Map<string, Port>();
	for (const [key, onSide] of neighbours) {
		const side = key.slice(key.lastIndexOf(":") + 1) as Side;
		const length = isVertical(side) ? NODE_WIDTH : NODE_HEIGHT;
		const gap = Math.min(
			PORT_GAP,
			(length - PORT_INSET * 2) / Math.max(1, onSide.size - 1),
		);
		[...onSide]
			.sort(([idA, a], [idB, b]) => a - b || idA.localeCompare(idB))
			.forEach(([otherId], index) => {
				ports.set(`${key}:${otherId}`, {
					side,
					at: length / 2 + (index - (onSide.size - 1) / 2) * gap,
				});
			});
	}

	return visible.map(({ source, target, from, to, sides }) => {
		const start = ports.get(`${source}:${sides[0]}:${target}`)!;
		const end = ports.get(`${target}:${sides[1]}:${source}`)!;
		return {
			source,
			target,
			start,
			end,
			...curve(
				portPoint(from, start),
				portPoint(to, end),
				isVertical(sides[0]),
			),
		};
	});
};
