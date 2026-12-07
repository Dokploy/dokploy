import http from "node:http";
import path from "node:path";
import { createServer } from "vite";

const appDir = path.resolve(import.meta.dirname, "..");
const server = http.createServer();

// Vite's module runner loads the server ~3x faster than tsx: node_modules stay
// on Node's native loader instead of going through a transform hook.
const vite = await createServer({
	root: appDir,
	configFile: path.join(appDir, "vite.config.ts"),
	appType: "custom",
	server: { middlewareMode: true, hmr: { server } },
});

globalThis.__DOKPLOY_DEV = { server, vite };
await vite.ssrLoadModule("/server/server.ts");
