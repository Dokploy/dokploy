export type NextParams = Record<string, string | string[]>;

type Segment =
	| { kind: "static"; value: string }
	| { kind: "dynamic"; name: string }
	| { kind: "catchAll"; name: string };

const parse = (nextPath: string): Segment[] =>
	nextPath
		.split("/")
		.filter(Boolean)
		.map((segment) => {
			const catchAll = segment.match(/^\[\.\.\.(.+)\]$/);
			if (catchAll?.[1]) return { kind: "catchAll", name: catchAll[1] };
			const dynamic = segment.match(/^\[(.+)\]$/);
			if (dynamic?.[1]) return { kind: "dynamic", name: dynamic[1] };
			return { kind: "static", value: segment };
		});

const RANK = { static: 0, dynamic: 1, catchAll: 2 } as const;

export const matchNextPath = (
	nextPath: string,
	pathname: string,
): NextParams | null => {
	const pattern = parse(nextPath);
	const parts = pathname.split("/").filter(Boolean).map(decodeURIComponent);
	const params: NextParams = {};
	for (let i = 0; i < pattern.length; i++) {
		const segment = pattern[i];
		if (!segment) break;
		if (segment.kind === "catchAll") {
			const rest = parts.slice(i);
			if (rest.length === 0) return null;
			params[segment.name] = rest;
			return params;
		}
		const part = parts[i];
		if (part === undefined) return null;
		if (segment.kind === "static") {
			if (segment.value !== part) return null;
		} else {
			params[segment.name] = part;
		}
	}
	return parts.length === pattern.length ? params : null;
};

/** Next.js precedence: static segments beat dynamic ones, which beat catch-alls. */
export const sortByNextPrecedence = <T extends { nextPath: string }>(
	routes: T[],
): T[] =>
	[...routes].sort((a, b) => {
		const sa = parse(a.nextPath);
		const sb = parse(b.nextPath);
		for (let i = 0; i < Math.max(sa.length, sb.length); i++) {
			const x = sa[i];
			const y = sb[i];
			if (!x) return 1;
			if (!y) return -1;
			if (x.kind !== y.kind) return RANK[x.kind] - RANK[y.kind];
		}
		return 0;
	});

export const findNextRoute = <T extends { nextPath: string }>(
	routes: T[],
	pathname: string,
): { route: T; params: NextParams } | null => {
	for (const route of routes) {
		const params = matchNextPath(route.nextPath, pathname);
		if (params) return { route, params };
	}
	return null;
};

/** Fills `[param]` placeholders from `query`, returning the path and the leftover query. */
export const interpolateNextPath = (
	nextPath: string,
	query: Record<string, unknown>,
): { pathname: string; rest: Record<string, unknown> } => {
	const rest = { ...query };
	const pathname = nextPath.replace(
		/\[(\.\.\.)?([^\]]+)\]/g,
		(_match, catchAll: string | undefined, name: string) => {
			const value = rest[name];
			delete rest[name];
			if (catchAll && Array.isArray(value)) {
				return value.map((v) => encodeURIComponent(String(v))).join("/");
			}
			return encodeURIComponent(String(value ?? ""));
		},
	);
	return { pathname, rest };
};
