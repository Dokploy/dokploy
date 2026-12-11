import { fork } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { createServer } from "vite";

const RESTART_EXIT_CODE = 75;

// Vite restarts itself when vite.config.ts or .env change, which closes the module
// runner server.ts was loaded with and leaves every request failing. The parent
// process only respawns the server whenever that happens.
if (!process.env.DOKPLOY_DEV_CHILD) {
	let child;
	const start = () => {
		child = fork(import.meta.filename, process.argv.slice(2), {
			env: { ...process.env, DOKPLOY_DEV_CHILD: "1" },
		});
		child.on("exit", (code, signal) => {
			if (code === RESTART_EXIT_CODE) return start();
			process.exit(code ?? (signal ? 1 : 0));
		});
	};
	for (const signal of ["SIGINT", "SIGTERM"]) {
		process.on(signal, () => child.kill(signal));
	}
	start();
} else {
	const appDir = path.resolve(import.meta.dirname, "..");
	const server = http.createServer();

	// Vite's module runner loads the server ~3x faster than tsx: node_modules stay
	// on Node's native loader instead of going through a transform hook.
	const vite = await createServer({
		root: appDir,
		configFile: path.join(appDir, "vite.config.ts"),
		appType: "custom",
		server: { middlewareMode: true, hmr: { server } },
		plugins: [
			{
				name: "dokploy-dev-restart",
				closeServer({ reason }) {
					if (reason === "restart") process.exit(RESTART_EXIT_CODE);
				},
			},
		],
	});

	globalThis.__DOKPLOY_DEV = { server, vite };
	await vite.ssrLoadModule("/server/server.ts");
}
