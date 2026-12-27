import { type Box, type Link, NODE_WIDTH, type Point } from "./canvas-layout";

type Side = "top" | "bottom" | "left" | "right";
type Sides = [Side, Side];
type Port = Point & { side: Side };

const SIDES: Side[] = ["bottom", "top", "right", "left"];
const NORMAL: Record<Side, Point> = {
	top: { x: 0, y: -1 },
	bottom: { x: 0, y: 1 },
	left: { x: -1, y: 0 },
	right: { x: 1, y: 0 },
};

const PORT_SPACING = 48;
const ARROW = 7;
const LABEL_HEIGHT = 22;

const isVertical = (side: Side) => side === "top" || side === "bottom";

const moveOut = ({ x, y, side }: Port, distance: number): Point => ({
	x: x + NORMAL[side].x * distance,
	y: y + NORMAL[side].y * distance,
});

const overlaps = (a: Box, b: Box) =>
	a.x < b.x + b.width &&
	a.x + a.width > b.x &&
	a.y < b.y + b.height &&
	a.y + a.height > b.y;

const isInside = (box: Box, { x, y }: Point) =>
	x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height;

const getPort = (box: Box, side: Side, index = 0, count = 1): Port => {
	const length = isVertical(side) ? NODE_WIDTH : box.height;
	const spacing = Math.min(PORT_SPACING, (length - 32) / count);
	const shift = (index - (count - 1) / 2) * spacing;
	return isVertical(side)
		? {
				side,
				x: box.x + NODE_WIDTH / 2 + shift,
				y: box.y + (side === "bottom" ? box.height : 0),
			}
		: {
				side,
				x: box.x + (side === "right" ? box.width : 0),
				y: box.y + box.height / 2 + shift,
			};
};

interface Route {
	path: string;
	/** Points along the line, from start to end. */
	points: Point[];
}

const CURVE_STEPS = 48;

const drawCurve = (start: Port, target: Port): Route => {
	const end = moveOut(target, ARROW);
	const dx = Math.abs(end.x - start.x);
	const dy = Math.abs(end.y - start.y);
	const bend =
		start.side === target.side
			? Math.min(90, 36 + Math.hypot(dx, dy) * 0.1)
			: Math.max(36, (isVertical(start.side) ? dy : dx) / 2);
	const a = moveOut(start, bend);
	const b = moveOut(target, ARROW + bend);
	const at = (axis: "x" | "y", t: number) => {
		const u = 1 - t;
		return (
			u ** 3 * start[axis] +
			3 * u ** 2 * t * a[axis] +
			3 * u * t ** 2 * b[axis] +
			t ** 3 * end[axis]
		);
	};
	return {
		path: `M${start.x} ${start.y} C${a.x} ${a.y} ${b.x} ${b.y} ${end.x} ${end.y}`,
		points: Array.from({ length: CURVE_STEPS + 1 }, (_, i) => ({
			x: at("x", i / CURVE_STEPS),
			y: at("y", i / CURVE_STEPS),
		})),
	};
};

const isClear = ({ points }: Route, boxes: Box[]) =>
	points.slice(1).every((point) => !boxes.some((box) => isInside(box, point)));

/** The sides that face each other first, then the ones that go around. */
const getCurveSides = (from: Box, to: Box): Sides[] => {
	const facing: Sides =
		to.y >= from.y + from.height
			? ["bottom", "top"]
			: from.y >= to.y + to.height
				? ["top", "bottom"]
				: to.x >= from.x
					? ["right", "left"]
					: ["left", "right"];
	return [facing, ...SIDES.map((side): Sides => [side, side])];
};

const TURN_COST = 60;
const CLEARANCE = 4;
const CORNER = 10;
/** Shared by all the lines of a canvas. The ones left when it runs out are drawn as curves. */
const MAX_STEPS = 60_000;

interface Step {
	x: number;
	y: number;
	vertical: boolean;
	cost: number;
	/** The cost so far plus the least it can take to arrive. */
	estimate: number;
	from?: Step;
	start: Port;
}

/** Keeps the step with the lowest estimate first. */
const createQueue = () => {
	const heap: Step[] = [];
	const estimateAt = (i: number) =>
		heap[i]?.estimate ?? Number.POSITIVE_INFINITY;
	const swap = (i: number, j: number) => {
		[heap[i], heap[j]] = [heap[j] as Step, heap[i] as Step];
	};
	return {
		push: (step: Step) => {
			let i = heap.push(step) - 1;
			while (i > 0) {
				const parent = (i - 1) >> 1;
				if (estimateAt(parent) <= estimateAt(i)) break;
				swap(i, parent);
				i = parent;
			}
		},
		pop: () => {
			const first = heap[0];
			const last = heap.pop();
			if (!last || !first || heap.length === 0) return first;
			heap[0] = last;
			for (let i = 0; ; ) {
				const left = 2 * i + 1;
				const child = estimateAt(left + 1) < estimateAt(left) ? left + 1 : left;
				if (estimateAt(i) <= estimateAt(child)) break;
				swap(i, child);
				i = child;
			}
			return first;
		},
	};
};

const toLanes = (values: number[]) =>
	Float64Array.from([...new Set(values)].sort((a, b) => a - b));

/**
 * Finds a short way with few turns through the space between the cards. The line may
 * only turn at `gap` from a card, which keeps the search small.
 */
const findWay = (
	starts: Port[],
	targets: Port[],
	boxes: Box[],
	gap: number,
	budget: { steps: number },
) => {
	const exits = [...starts, ...targets].map((port) => moveOut(port, gap));
	const xs = toLanes([
		...boxes.flatMap((box) => [box.x - gap, box.x + box.width + gap]),
		...exits.map((exit) => exit.x),
	]);
	const ys = toLanes([
		...boxes.flatMap((box) => [box.y - gap, box.y + box.height + gap]),
		...exits.map((exit) => exit.y),
	]);

	/** For each lane used, which of its segments a card blocks. */
	const blocked = new Map<number, Uint8Array>();
	const getBlocked = (lane: number, vertical: boolean) => {
		const key = lane * 2 + Number(vertical);
		const known = blocked.get(key);
		if (known) return known;
		const at = (vertical ? xs : ys)[lane] ?? 0;
		const along = vertical ? ys : xs;
		const segments = new Uint8Array(along.length);
		for (const box of boxes) {
			const [side, thickness, low, length] = vertical
				? [box.x, box.width, box.y, box.height]
				: [box.y, box.height, box.x, box.width];
			if (at <= side - CLEARANCE || at >= side + thickness + CLEARANCE)
				continue;
			for (let i = 0; i < along.length - 1; i++) {
				const from = along[i] ?? 0;
				const to = along[i + 1] ?? 0;
				if (from >= low + length + CLEARANCE) break;
				if (to > low - CLEARANCE) segments[i] = 1;
			}
		}
		blocked.set(key, segments);
		return segments;
	};

	const toCell = (port: Port) => {
		const { x, y } = moveOut(port, gap);
		return { x: xs.indexOf(x), y: ys.indexOf(y) };
	};
	const goals = targets.map((target) => ({ target, ...toCell(target) }));
	const remaining = (x: number, y: number) => {
		let least = Number.POSITIVE_INFINITY;
		for (const goal of goals) {
			const distance =
				Math.abs((xs[goal.x] ?? 0) - (xs[x] ?? 0)) +
				Math.abs((ys[goal.y] ?? 0) - (ys[y] ?? 0));
			if (distance < least) least = distance;
		}
		return least;
	};

	const queue = createQueue();
	for (const start of starts) {
		const exit = moveOut(start, gap);
		if (boxes.some((box) => isInside(box, exit))) continue;
		const { x, y } = toCell(start);
		queue.push({
			x,
			y,
			vertical: isVertical(start.side),
			cost: 0,
			estimate: remaining(x, y),
			start,
		});
	}

	const visited = new Uint8Array(xs.length * ys.length * 2);
	for (let step = queue.pop(); step; step = queue.pop()) {
		const { x, y, vertical, cost, start } = step;
		const key = (x * ys.length + y) * 2 + Number(vertical);
		if (visited[key]) continue;
		visited[key] = 1;
		if (budget.steps-- <= 0) return null;

		const goal = goals.find(
			(g) => g.x === x && g.y === y && isVertical(g.target.side) === vertical,
		);
		if (goal) {
			const points: Point[] = [];
			for (let at: Step | undefined = step; at; at = at.from) {
				points.unshift({ x: xs[at.x] ?? 0, y: ys[at.y] ?? 0 });
			}
			return { start, target: goal.target, points };
		}

		const least = remaining(x, y);
		queue.push({
			...step,
			vertical: !vertical,
			cost: cost + TURN_COST,
			estimate: cost + TURN_COST + least,
		});
		const segments = getBlocked(vertical ? x : y, vertical);
		const along = vertical ? ys : xs;
		const at = vertical ? y : x;
		for (const next of [at - 1, at + 1]) {
			if (next < 0 || next >= along.length || segments[Math.min(at, next)]) {
				continue;
			}
			const cell = vertical ? { x, y: next } : { x: next, y };
			const total = cost + Math.abs((along[next] ?? 0) - (along[at] ?? 0));
			queue.push({
				...cell,
				vertical,
				cost: total,
				estimate: total + remaining(cell.x, cell.y),
				from: step,
				start,
			});
		}
	}
	return null;
};

const drawWay = ({
	start,
	target,
	points,
}: NonNullable<ReturnType<typeof findWay>>): Route => {
	const all = [start, ...points, moveOut(target, ARROW)];
	const corners = all.filter((point, i) => {
		const before = all[i - 1];
		const after = all[i + 1];
		if (!before || !after) return true;
		const isStraight =
			(before.x === point.x && point.x === after.x) ||
			(before.y === point.y && point.y === after.y);
		return !isStraight;
	});

	const towards = (from: Point, to: Point, distance: number): Point => {
		const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
		const ratio = Math.min(distance, length / 2) / length;
		return {
			x: from.x + (to.x - from.x) * ratio,
			y: from.y + (to.y - from.y) * ratio,
		};
	};
	const path = corners.map((corner, i) => {
		const before = corners[i - 1];
		const after = corners[i + 1];
		if (!before) return `M${corner.x} ${corner.y}`;
		if (!after) return `L${corner.x} ${corner.y}`;
		const a = towards(corner, before, CORNER);
		const b = towards(corner, after, CORNER);
		return `L${a.x} ${a.y} Q${corner.x} ${corner.y} ${b.x} ${b.y}`;
	});
	return {
		path: path.join(" "),
		points: corners.flatMap((corner, i) => {
			const next = corners[i + 1];
			if (!next) return [corner];
			const steps = Math.ceil(
				Math.hypot(next.x - corner.x, next.y - corner.y) / 12,
			);
			return Array.from({ length: steps }, (_, step) => ({
				x: corner.x + ((next.x - corner.x) * step) / steps,
				y: corner.y + ((next.y - corner.y) * step) / steps,
			}));
		}),
	};
};

const drawArrow = (target: Port) => {
	const end = moveOut(target, ARROW);
	const wing = isVertical(target.side) ? { x: 4.5, y: 0 } : { x: 0, y: 4.5 };
	return `M${end.x - wing.x} ${end.y - wing.y} L${end.x + wing.x} ${end.y + wing.y} L${target.x} ${target.y}Z`;
};

/** The free place for a label nearest to the middle of its line, or right above or below it. */
const placeLabel = (points: Point[], width: number, taken: Box[]) => {
	const middle = (points.length - 1) / 2;
	const byDistance = points
		.map((point, i) => ({ point, distance: Math.abs(i - middle) }))
		.sort((a, b) => a.distance - b.distance)
		.map(({ point }) => point);
	const center = byDistance[0];
	if (!center) return undefined;
	const nearby = Array.from({ length: 16 }, (_, i) => (i + 1) * 12).flatMap(
		(offset) => [
			{ x: center.x, y: center.y - offset },
			{ x: center.x, y: center.y + offset },
		],
	);
	return [...byDistance, ...nearby].find(({ x, y }) => {
		const box = {
			x: x - width / 2,
			y: y - LABEL_HEIGHT / 2,
			width,
			height: LABEL_HEIGHT,
		};
		return !taken.some((other) => overlaps(box, other));
	});
};

/** Draws every connection as a curve, or through the space between the cards when a curve would hide. */
export const routeLinks = <T extends Link>(
	links: T[],
	boxes: Map<string, Box>,
	labelWidth: (link: T) => number,
) => {
	const cards = [...boxes.values()];
	// Lines in the same space keep a different distance from the cards, so they don't merge.
	const gapOf = (index: number) => 12 + (index % 4) * 4;

	const budget = { steps: MAX_STEPS };

	const planned = links.flatMap((link, index) => {
		const from = boxes.get(link.from);
		const to = boxes.get(link.to);
		if (!from || !to) return [];
		const options = getCurveSides(from, to);
		const curve = options.find(([start, target]) =>
			isClear(drawCurve(getPort(from, start), getPort(to, target)), cards),
		);
		if (curve) return [{ link, from, to, sides: curve, gap: gapOf(index) }];
		const way = findWay(
			SIDES.map((side) => getPort(from, side)),
			SIDES.map((side) => getPort(to, side)),
			cards,
			gapOf(index),
			budget,
		);
		const sides: Sides = way
			? [way.start.side, way.target.side]
			: (options[0] ?? ["bottom", "top"]);
		return [{ link, from, to, sides, gap: gapOf(index) }];
	});
	type Planned = (typeof planned)[number];

	/** Every line on a side gets its own port, ordered by where it goes. */
	const portOf = (route: Planned, box: Box, side: Side) => {
		const farEnd = (r: Planned) => (r.from === box ? r.to : r.from);
		const onSide = planned
			.filter(
				(r) =>
					(r.from === box && r.sides[0] === side) ||
					(r.to === box && r.sides[1] === side),
			)
			.sort((r1, r2) => {
				const a = farEnd(r1);
				const b = farEnd(r2);
				return isVertical(side)
					? a.x - b.x || a.y - b.y
					: a.y - b.y || a.x - b.x;
			});
		return getPort(box, side, onSide.indexOf(route), onSide.length);
	};

	const labels: { link: T; box: Box }[] = [];
	return planned.map((plan) => {
		const { link, from, to, sides, gap } = plan;
		const start = portOf(plan, from, sides[0]);
		const target = portOf(plan, to, sides[1]);
		const curve = drawCurve(start, target);
		const way = isClear(curve, cards)
			? null
			: findWay([start], [target], cards, gap, budget);
		const { path, points } = way ? drawWay(way) : curve;

		const width = labelWidth(link);
		const label = placeLabel(points, width, [
			...cards,
			// Labels show together when their lines share a card.
			...labels
				.filter(({ link: other }) =>
					[other.from, other.to].some(
						(id) => id === link.from || id === link.to,
					),
				)
				.map(({ box }) => box),
		]);
		if (label) {
			labels.push({
				link,
				box: {
					x: label.x - width / 2,
					y: label.y - LABEL_HEIGHT / 2,
					width,
					height: LABEL_HEIGHT,
				},
			});
		}
		return { link, path, arrow: drawArrow(target), points, label };
	});
};
