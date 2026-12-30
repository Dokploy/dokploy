import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { httpBatchLink, unstable_localLink } from "@trpc/client";
import { createTRPCQueryUtils } from "@trpc/react-query";
import superjson from "superjson";
import type { AppRouter } from "@/server/api/root";
import { apiFetch } from "~/lib/api-fetch";
import { api, links } from "~/utils/api";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
	const queryClient = new QueryClient({
		defaultOptions: {
			// Without it, what a loader just fetched is refetched as soon as the component mounts.
			queries: { staleTime: 5000 },
		},
	});
	const ssrApi = import.meta.env.SSR ? globalThis.__DOKPLOY_SSR_API : undefined;
	const trpcClient = api.createClient(
		import.meta.env.SSR
			? {
					links: [
						ssrApi
							? unstable_localLink({
									router: ssrApi.router,
									createContext: ssrApi.createContext,
									transformer: superjson,
								})
							: httpBatchLink({
									url: "/api/trpc",
									transformer: superjson,
									fetch: (url, init) =>
										apiFetch(String(url), init as RequestInit),
								}),
					],
				}
			: { links },
	);
	const trpc = createTRPCQueryUtils({ queryClient, client: trpcClient });

	const router = createRouter({
		routeTree,
		context: { queryClient, trpc },
		scrollRestoration: true,
		// The app shell scrolls inside its panel, not the window.
		scrollToTopSelectors: ["[data-scroll-restoration-id=app-main]"],
		defaultPreload: "intent",
		// Pages with a pendingComponent swap to it this soon, so the sidebar never points at a page that
		// isn't on screen. Faster loads skip it, and once shown it stays long enough not to flicker.
		defaultPendingMs: 100,
		defaultPendingMinMs: 200,
		Wrap: ({ children }) => (
			<api.Provider client={trpcClient} queryClient={queryClient}>
				{children}
			</api.Provider>
		),
	});
	setupRouterSsrQueryIntegration({ router, queryClient });

	return router;
}

export type RouterContext = {
	queryClient: QueryClient;
	trpc: ReturnType<typeof createTRPCQueryUtils<AppRouter>>;
};

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
}
