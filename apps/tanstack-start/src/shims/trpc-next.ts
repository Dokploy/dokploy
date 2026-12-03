import type { QueryClientConfig } from "@tanstack/react-query";
import type { CreateTRPCClientOptions } from "@trpc/client";
import { createTRPCReact } from "@trpc/react-query";
import type { AnyRouter } from "@trpc/server";

interface WithTRPCConfig<TRouter extends AnyRouter> {
	config: () => CreateTRPCClientOptions<TRouter> & {
		queryClientConfig?: QueryClientConfig;
	};
	ssr?: boolean;
	transformer?: unknown;
}

let nextConfig: WithTRPCConfig<AnyRouter> | null = null;

export const getTRPCNextConfig = () => {
	if (!nextConfig) {
		throw new Error(
			"createTRPCNext() has not been called (import @/utils/api first)",
		);
	}
	return nextConfig;
};

/**
 * @trpc/next's createTRPCNext without Next: same hooks (it is createTRPCReact
 * underneath), and the config is kept for the app-level provider that replaces withTRPC.
 */
export const createTRPCNext = <TRouter extends AnyRouter>(
	opts: WithTRPCConfig<TRouter>,
) => {
	nextConfig = opts as unknown as WithTRPCConfig<AnyRouter>;
	const trpc = createTRPCReact<TRouter>();
	return new Proxy(trpc as object, {
		get(target, prop, receiver) {
			if (prop === "withTRPC") {
				return <T>(component: T) => component;
			}
			return Reflect.get(target, prop, receiver);
		},
	}) as typeof trpc & { withTRPC: <T>(component: T) => T };
};
