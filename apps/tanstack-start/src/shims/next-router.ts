import {
	type AnyRouter,
	useLocation,
	useMatches,
	useRouter as useTanstackRouter,
} from "@tanstack/react-router";
import { useMemo } from "react";
import { interpolateNextPath } from "~/lib/next-path";

export type NextUrl =
	| string
	| {
			pathname?: string | null;
			query?: Record<string, unknown> | null;
			hash?: string | null;
	  };

interface TransitionOptions {
	shallow?: boolean;
	scroll?: boolean;
}

type Query = Record<string, string | string[]>;

let routerInstance: AnyRouter | null = null;

export const setRouterInstance = (router: AnyRouter) => {
	routerInstance = router;
};

const searchToQuery = (searchStr: string): Query => {
	const query: Query = {};
	for (const [key, value] of new URLSearchParams(searchStr)) {
		const existing = query[key];
		if (existing === undefined) query[key] = value;
		else if (Array.isArray(existing)) existing.push(value);
		else query[key] = [existing, value];
	}
	return query;
};

export const buildHref = (url: NextUrl, currentPathname: string): string => {
	if (typeof url === "string") {
		if (url.startsWith("?") || url.startsWith("#")) {
			return `${currentPathname}${url}`;
		}
		return url;
	}
	const { pathname, rest } = interpolateNextPath(
		url.pathname ?? currentPathname,
		url.query ?? {},
	);
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(rest)) {
		if (value === undefined || value === null) continue;
		if (Array.isArray(value)) {
			for (const v of value) params.append(key, String(v));
		} else {
			params.set(key, String(value));
		}
	}
	const search = params.toString();
	const hash = url.hash ? `#${url.hash.replace(/^#/, "")}` : "";
	return `${pathname}${search ? `?${search}` : ""}${hash}`;
};

/** "/dashboard/project/$projectId" -> "/dashboard/project/[projectId]", what next/router reports as pathname. */
const routeIdToNextPath = (routeId: string) =>
	(routeId.replace(/\/$/, "") || "/").replace(/\$([^/]+)/g, "[$1]");

const isExternal = (href: string) => /^[a-z][a-z\d+.-]*:|^\/\//i.test(href);

export const navigate = (
	router: AnyRouter | null,
	url: NextUrl,
	currentPathname: string,
	replace: boolean,
	options?: TransitionOptions,
) => {
	const href = buildHref(url, currentPathname);
	if (!router || isExternal(href)) {
		if (replace) window.location.replace(href);
		else window.location.assign(href);
		return Promise.resolve(true);
	}
	return router
		.navigate({
			href,
			replace,
			resetScroll: options?.scroll !== false,
		})
		.then(() => true);
};

const routerEvents = {
	on: (_event: string, _handler: (...args: unknown[]) => void) => {},
	off: (_event: string, _handler: (...args: unknown[]) => void) => {},
	emit: (_event: string, ..._args: unknown[]) => {},
};

/**
 * The location of the page on screen. useLocation() moves as soon as a
 * navigation starts, while the previous page is still rendered; Next only
 * changed router.pathname together with the new page, and the shared layout
 * relies on that (e.g. DashboardLayout hides its header on project pages).
 */
export const useRenderedLocation = () => {
	const router = useTanstackRouter();
	const leaf = useMatches({
		select: (matches) => {
			const match = matches[matches.length - 1];
			return match
				? {
						routeId: match.routeId,
						params: match.params,
						pathname: match.pathname,
						search: match.search,
					}
				: undefined;
		},
	});
	const location = useLocation();
	return useMemo(() => {
		if (!leaf) return { ...location, routeId: undefined, params: undefined };
		return {
			routeId: leaf.routeId,
			params: leaf.params as Record<string, string>,
			pathname:
				leaf.pathname.length > 1 && leaf.pathname.endsWith("/")
					? leaf.pathname.slice(0, -1)
					: leaf.pathname,
			searchStr: router.options.stringifySearch(leaf.search),
			hash: location.hash,
		};
	}, [leaf, location, router]);
};

/** next/router's useRouter (pages router) on top of TanStack Router. */
export const useRouter = () => {
	const router = useTanstackRouter();
	const location = useRenderedLocation();

	return useMemo(() => {
		const pattern = location.routeId
			? routeIdToNextPath(location.routeId)
			: location.pathname;
		const query: Query = {
			...searchToQuery(location.searchStr),
			...location.params,
		};
		const current = location.pathname;
		return {
			pathname: pattern,
			route: pattern,
			asPath: `${location.pathname}${location.searchStr}${location.hash ? `#${location.hash}` : ""}`,
			query,
			isReady: true,
			isFallback: false,
			basePath: "",
			events: routerEvents,
			push: (url: NextUrl, _as?: unknown, options?: TransitionOptions) =>
				navigate(router, url, current, false, options),
			replace: (url: NextUrl, _as?: unknown, options?: TransitionOptions) =>
				navigate(router, url, current, true, options),
			back: () => router.history.back(),
			forward: () => router.history.forward(),
			reload: () => window.location.reload(),
			prefetch: (_url: string) => Promise.resolve(),
		};
	}, [location, router]);
};

const singletonRouter = {
	push: (url: NextUrl, _as?: unknown, options?: TransitionOptions) =>
		navigate(routerInstance, url, window.location.pathname, false, options),
	replace: (url: NextUrl, _as?: unknown, options?: TransitionOptions) =>
		navigate(routerInstance, url, window.location.pathname, true, options),
	back: () => window.history.back(),
	reload: () => window.location.reload(),
	events: routerEvents,
};

export default singletonRouter;
