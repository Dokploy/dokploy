export type Point = { x: number; y: number };
export type Connection = { source: string; target: string };

export const NODE_WIDTH = 240;
export const NODE_HEIGHT = 116;
/** The strip with volumes that sticks out under a card. Its room is always kept, so adding one moves nothing. */
export const SHELF_HEIGHT = 36;
const COLUMN_GAP = 96;
const ROW_GAP = 32;
const STEP_X = NODE_WIDTH + COLUMN_GAP;
const STEP_Y = NODE_HEIGHT + SHELF_HEIGHT + ROW_GAP;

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
	Math.abs(a.y - b.y) < NODE_HEIGHT + SHELF_HEIGHT;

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

export const connectionPath = (from: Point, to: Point) => {
	const start = { x: from.x + NODE_WIDTH, y: from.y + NODE_HEIGHT / 2 };
	const end = { x: to.x, y: to.y + NODE_HEIGHT / 2 };
	const bend = Math.max(48, Math.abs(end.x - start.x) / 2);
	return `M ${start.x} ${start.y} C ${start.x + bend} ${start.y}, ${end.x - bend} ${end.y}, ${end.x} ${end.y}`;
};
