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
/** What a phone can show without making the cards too small to read. */
export const MAX_PHONE_ROW = 2;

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
	maxRow = MAX_ROW,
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
	const rows = [...layers, loose].flatMap((layer) => chunk(layer, maxRow));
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
