import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { httpBatchLink } from "@trpc/client";
import { createTRPCQueryUtils } from "@trpc/react-query";
import superjson from "superjson";
import type { AppRouter } from "@/server/api/root";
import { api } from "@/utils/api";
import { apiFetch } from "~/lib/api-fetch";
import { routeTree } from "./routeTree.gen";
import { setRouterInstance } from "./shims/next-router";
import { getTRPCNextConfig } from "./shims/trpc-next";

export function getRouter() {
	const queryClient = new QueryClient();
	const trpcClient = api.createClient(
		typeof window === "undefined"
			? {
					links: [
						httpBatchLink({
							url: "/api/trpc",
							transformer: superjson,
							fetch: (url, init) => apiFetch(String(url), init as RequestInit),
						}),
					],
				}
			: getTRPCNextConfig().config(),
	);
	const trpc = createTRPCQueryUtils({ queryClient, client: trpcClient });

	const router = createRouter({
		routeTree,
		context: { queryClient, trpc },
		scrollRestoration: true,
		defaultPreload: "intent",
		Wrap: ({ children }) => (
			<api.Provider client={trpcClient} queryClient={queryClient}>
				{children}
			</api.Provider>
		),
	});
	setupRouterSsrQueryIntegration({ router, queryClient });

	if (typeof window !== "undefined") {
		setRouterInstance(router);
	}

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
