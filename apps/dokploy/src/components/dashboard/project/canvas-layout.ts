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

/** Keeps the end of a straight line off the rounded corners. */
const ALIGN_INSET = 14;

/** The part of two cards that lies side by side or above each other, where a straight line can join them. */
const sharedRange = (a: Card, b: Card, axis: "x" | "y") => {
	const size = (card: Card) => (axis === "x" ? NODE_WIDTH : card.height);
	return {
		first: Math.max(a[axis], b[axis]) + ALIGN_INSET,
		last: Math.min(a[axis] + size(a), b[axis] + size(b)) - ALIGN_INSET,
	};
};

/** The sides a line runs between, so it never loops around a card and always has room for its arrow. */
export const connectionSides = (from: Card, to: Card): [Side, Side] => {
	const toRight = to.x - (from.x + NODE_WIDTH);
	const toLeft = from.x - (to.x + NODE_WIDTH);
	const below = to.y - (from.y + from.height);
	const above = from.y - (to.y + to.height);
	const gapX = Math.max(toRight, toLeft);
	const gapY = Math.max(below, above);
	const xSides: [Side, Side] =
		toRight >= toLeft ? ["right", "left"] : ["left", "right"];
	const ySides: [Side, Side] =
		below >= above ? ["bottom", "top"] : ["top", "bottom"];
	const canAlign = (axis: "x" | "y") => {
		const { first, last } = sharedRange(from, to, axis);
		return first <= last;
	};

	// Close cards that only meet at a corner: around the corner there is more room than through the gap.
	// The choice depends on the cards alone, as two services that use each other share one line.
	if (gapX < MIN_BEND && gapY >= 0 && gapY < MIN_BEND && !canAlign("x")) {
		return below >= above ? [xSides[0], ySides[1]] : [ySides[0], xSides[1]];
	}
	if (gapY < 0 && gapX >= 0 && gapX < MIN_BEND && !canAlign("y")) {
		const toIsLower = to.y > from.y;
		return toRight >= toLeft
			? [toIsLower ? "bottom" : "top", xSides[1]]
			: [xSides[0], toIsLower ? "top" : "bottom"];
	}
	return gapX < MIN_BEND && gapY >= 0 ? ySides : xSides;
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

const OUTWARDS: Record<Side, Point> = {
	left: { x: -1, y: 0 },
	right: { x: 1, y: 0 },
	top: { x: 0, y: -1 },
	bottom: { x: 0, y: 1 },
};

type Curve = [Point, Point, Point, Point];

const curveBetween = (start: Point, end: Point, sides: [Side, Side]): Curve => {
	const turnsCorner = isVertical(sides[0]) !== isVertical(sides[1]);
	const control = (point: Point, side: Side, other: Point): Point => {
		const [along, across] = isVertical(side)
			? (["y", "x"] as const)
			: (["x", "y"] as const);
		const distance = other[along] - point[along];
		const length = Math.abs(distance);
		if (turnsCorner) {
			return {
				x: point.x + OUTWARDS[side].x * length * 0.6,
				y: point.y + OUTWARDS[side].y * length * 0.6,
			};
		}
		// The further a line goes sideways, the longer its bend, or it would turn sharply next to the card.
		const sideways = Math.abs(other[across] - point[across]);
		const bend = Math.min(
			length,
			Math.max(length / 2, MIN_BEND, sideways * 0.4),
		);
		return { ...point, [along]: point[along] + Math.sign(distance) * bend };
	};
	return [
		start,
		control(start, sides[0], end),
		control(end, sides[1], start),
		end,
	];
};

const toPath = (curve: Curve) => {
	const [start, ...rest] = curve.map(({ x, y }) => `${x} ${y}`);
	return `M ${start} C ${rest.join(", ")}`;
};

const pointOnCurve = ([a, b, c, d]: Curve, t: number): Point => {
	const u = 1 - t;
	const mix = (axis: "x" | "y") =>
		u ** 3 * a[axis] +
		3 * u ** 2 * t * b[axis] +
		3 * u * t ** 2 * c[axis] +
		t ** 3 * d[axis];
	return { x: mix("x"), y: mix("y") };
};

const ARROW_LENGTH = 8;

/** The direction of the piece of line under the arrow, which can still be turning towards the card. */
const arrowAngle = (curve: Curve) => {
	const tip = curve[3];
	let t = 1;
	let back = tip;
	while (t > 0 && Math.hypot(tip.x - back.x, tip.y - back.y) < ARROW_LENGTH) {
		t -= 0.01;
		back = pointOnCurve(curve, Math.max(0, t));
	}
	return (Math.atan2(tip.y - back.y, tip.x - back.x) * 180) / Math.PI;
};

export type ConnectionLine = Connection & {
	start: Port;
	end: Port;
	path: string;
	hasDot: boolean;
	arrow: Point & { angle: number };
};

/** Lines up both ends when the cards are too close for a curve, so the line is a short straight one. */
const alignPorts = (
	from: Card,
	to: Card,
	start: Port,
	end: Port,
): [Port, Port] => {
	if (isVertical(start.side) !== isVertical(end.side)) return [start, end];
	const [across, along] = isVertical(start.side)
		? (["x", "y"] as const)
		: (["y", "x"] as const);
	const a = portPoint(from, start);
	const b = portPoint(to, end);
	const { first, last } = sharedRange(from, to, across);
	if (Math.abs(a[along] - b[along]) >= MIN_BEND || first > last) {
		return [start, end];
	}
	const middle = (a[across] + b[across]) / 2;
	const shared = Math.min(last, Math.max(first, middle));
	return [
		{ ...start, at: shared - from[across] },
		{ ...end, at: shared - to[across] },
	];
};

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
		const [start, end] = alignPorts(
			from,
			to,
			ports.get(`${source}:${sides[0]}:${target}`)!,
			ports.get(`${target}:${sides[1]}:${source}`)!,
		);
		const first = portPoint(from, start);
		const tip = portPoint(to, end);
		const curve = curveBetween(first, tip, sides);
		return {
			source,
			target,
			start,
			end,
			path: toPath(curve),
			// The arrow alone fills a gap this small.
			hasDot: Math.hypot(tip.x - first.x, tip.y - first.y) > 16,
			arrow: { ...tip, angle: arrowAngle(curve) },
		};
	});
};
