import type { IncomingMessage, ServerResponse } from "node:http";
import { nodeHTTPRequestHandler } from "@trpc/server/adapters/node-http";
import { appRouter } from "@/server/api/root";
import { createTRPCContext } from "@/server/api/trpc";

export default function handler(
	req: IncomingMessage,
	res: ServerResponse,
	path: string,
) {
	return nodeHTTPRequestHandler({
		router: appRouter,
		createContext: (opts) => createTRPCContext(opts as never),
		onError:
			process.env.NODE_ENV === "development"
				? ({ path, error }) => {
						console.error(
							`❌ tRPC failed on ${path ?? "<no-path>"}: ${error.message}`,
						);
					}
				: undefined,
		req,
		res,
		path,
	});
}
