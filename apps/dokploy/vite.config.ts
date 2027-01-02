import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// Next inlines NEXT_PUBLIC_* at build time; components read them via process.env.
const nextPublicEnv = () => {
	const env = loadEnv("production", import.meta.dirname, "NEXT_PUBLIC_");
	const referenced = new Set<string>();
	const scan = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) scan(full);
			else if (/\.tsx?$/.test(entry.name)) {
				for (const match of fs
					.readFileSync(full, "utf8")
					.matchAll(/process\.env\.(NEXT_PUBLIC_\w+)/g)) {
					if (match[1]) referenced.add(match[1]);
				}
			}
		}
	};
	scan(path.join(import.meta.dirname, "src"));
	return Object.fromEntries(
		[...referenced].map((key) => [
			`process.env.${key}`,
			JSON.stringify(process.env[key] ?? env[key] ?? ""),
		]),
	);
};

export default defineConfig(({ command }) => ({
	plugins: [
		// Dev runs Vite in middleware mode inside server/server.ts, where Start skips its SSR middleware by default.
		tanstackStart({ vite: { installDevServerMiddleware: true } }),
		react(),
		tailwindcss(),
	],
	define: nextPublicEnv(),
	// Dev deployments clone apps into .docker, and a cloned tsconfig.json makes Vite reload the page.
	server: {
		watch: { ignored: [path.join(import.meta.dirname, ".docker/**")] },
	},
	// The production SSR bundle is self-contained, so the image only ships the API server's dependencies.
	ssr:
		command === "build"
			? { noExternal: true }
			: // Start inlines every package that integrates with it, and better-auth's ~190 modules were transformed on every server start.
				{ external: ["better-auth"] },
	// Start scopes dep discovery to its own entries, so these were served as ~80 loose modules per page load in dev.
	optimizeDeps: {
		include: [
			"better-auth/client",
			"better-auth/react",
			"better-auth/client/plugins",
			// Start excludes @tanstack/react-router from prebundling, which left ~100 router and seroval modules loading one by one.
			"@tanstack/react-router",
			"@tanstack/react-start > @tanstack/react-router > @tanstack/router-core",
			"@tanstack/react-start > @tanstack/react-router > @tanstack/router-core/isServer",
			"@tanstack/react-start > @tanstack/react-router > @tanstack/router-core/ssr/client",
			"@tanstack/react-start > @tanstack/react-router > @tanstack/router-core/scroll-restoration-script",
			"@tanstack/react-start > @tanstack/react-router > @tanstack/router-core > seroval",
			// The terminal is lazy-loaded, so without these Vite discovers xterm on first open, re-optimizes and the page fails with "Outdated Optimize Dep".
			"@xterm/xterm",
			"@xterm/addon-attach",
			"@xterm/addon-clipboard",
			"xterm-addon-fit",
		],
	},
	resolve: {
		// One QueryClient context for the router integration and the tRPC hooks.
		dedupe: ["@tanstack/react-query", "@tanstack/query-core"],
		tsconfigPaths: true,
	},
}));
